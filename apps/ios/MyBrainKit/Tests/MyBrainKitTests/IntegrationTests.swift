import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import MyBrainKit

// Contract tests against the real Rust backend (apps/server-rs). Skipped unless a server is running:
//
//   IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN=<token> MYBRAIN_MCP_ENABLED=true \
//     MYBRAIN_MCP_TOKEN=<mcp-token> PORT=18787 DATABASE_URL=file:/tmp/it.db cargo run --manifest-path apps/server-rs/Cargo.toml
//   MYBRAIN_IT_BASE_URL=http://localhost:18787 MYBRAIN_IT_TOKEN=<token> MYBRAIN_IT_MCP_TOKEN=<mcp-token> swift test
//
// (apps/ios/scripts/run_integration_tests.sh does both.)

@MainActor
final class IntegrationTests: XCTestCase {
  private var baseURL: URL!
  private var token: String!

  override func setUp() async throws {
    let env = ProcessInfo.processInfo.environment
    guard let raw = env["MYBRAIN_IT_BASE_URL"], let url = URL(string: raw), let token = env["MYBRAIN_IT_TOKEN"] else {
      throw XCTSkip("MYBRAIN_IT_BASE_URL / MYBRAIN_IT_TOKEN not set: real-backend integration tests skipped")
    }
    baseURL = url
    self.token = token
    MapSaveQueue.debounceNanoseconds = 5_000_000
  }

  private func client(token override: String? = nil) -> MyBrainAPIClient {
    let value = override ?? token!
    return MyBrainAPIClient(baseURL: baseURL, tokenProvider: { value })
  }

  private func library(_ storage: InMemoryCanvasStorage = InMemoryCanvasStorage()) -> CanvasLibrary {
    let client = client()
    return CanvasLibrary(storage: storage, client: { client })
  }

  func testHealthAndAuthentication() async {
    let good = await client().health()
    XCTAssertEqual(good, ServerHealth(reachable: true, authenticated: true, schemaVersion: "ai.v1"))
    let bad = await client(token: "wrong-token-wrong-token-wrong-token").health()
    XCTAssertTrue(bad.reachable)
    XCTAssertFalse(bad.authenticated)
    let unauthorized = await client(token: "wrong-token-wrong-token-wrong-token").listMaps()
    XCTAssertEqual(unauthorized.failure, .unauthorized)
  }

  /// Editing on iOS → server → reload yields exactly the editor's draft: opening a synced map never re-saves it.
  func testEditorDraftRoundTripsThroughTheServerUnchanged() async throws {
    let lib = library()
    let id = lib.createCanvas()
    let editor = IdeaMapEditor(draft: try XCTUnwrap(lib.activeDraft))
    editor.onDraftChange = { lib.storeDraft($0, for: id) }
    editor.startTheme("統合テスト 😀")
    editor.addChildNode(label: "顧客")
    editor.editDescription("user-node-1", "情シス担当")
    editor.editDisplayLabel("user-node-1", "ペルソナ")
    editor.editSubitems("user-node-1", ["50〜300名", "バックオフィス"])
    editor.updateMarkdown("user-node-1", "# 仮説\n- [ ] 5社ヒアリング\n<script>alert(1)</script>")
    editor.addChildNode(to: "root", label: "課題")
    editor.addConnection(from: "user-node-1", to: "user-node-2")
    editor.addNote("要確認メモ")
    editor.beginMove("user-node-2")
    editor.commitMove("user-node-2", to: .percent(left: -12, top: 77))
    await lib.syncCanvas(id)
    let entry = try XCTUnwrap(lib.entries.first { $0.id == id })
    XCTAssertEqual(lib.status(for: id), .synced)
    XCTAssertFalse(entry.dirty)
    let mapId = try XCTUnwrap(entry.remoteMapId)

    let loaded = try await client().getMap(mapId).get()
    // The server normalizes absent descriptions to "" and absent comment authors to USER (the web
    // maps them identically); everything else must survive the round trip exactly.
    XCTAssertEqual(loaded.draft, serverNormalized(editor.draft), "server round trip must be lossless up to normalization")
    // And the normalized form is a fixed point: saving it again changes nothing on reload.
    let resaved = try await client().saveMap(mapId, draft: loaded.draft, expectedRevision: loaded.remote.revision, requestId: UUID().uuidString.lowercased()).get()
    let reloaded = try await client().getMap(mapId).get()
    XCTAssertEqual(reloaded.draft, loaded.draft)
    XCTAssertEqual(reloaded.remote.revision, resaved.revision)
    XCTAssertEqual(loaded.remote.revision, entry.remoteRevision)
    let summaries = try await client().listMaps().get()
    XCTAssertEqual(summaries.first { $0.id == mapId }?.importId, id)
    _ = await client().deleteMap(mapId)
  }

  private func serverNormalized(_ draft: LocalIdeaMapDraft) -> LocalIdeaMapDraft {
    var copy = draft
    copy.nodes = copy.nodes.map { var node = $0; node.description = node.description ?? ""; return node }
    copy.nodeComments = copy.nodeComments.map { var comment = $0; comment.createdBy = comment.createdBy ?? .user; return comment }
    return copy
  }

  func testOptimisticConcurrencyAndIdempotentReplay() async throws {
    let draft: LocalIdeaMapDraft = { var d = blankDraft(title: "競合テスト"); d.hasStarted = true; return d }()
    let api = client()
    let importId = UUID().uuidString.lowercased()
    let imported = try await api.importLocalDraft(draft, importId: importId).get()
    let again = try await api.importLocalDraft(draft, importId: importId).get()
    XCTAssertEqual(again.mapId, imported.mapId, "import is idempotent per import_id")
    var edited = draft
    edited.theme = "競合テスト2"
    let firstRequest = UUID().uuidString.lowercased()
    let malformedId = await api.saveMap(imported.mapId, draft: edited, expectedRevision: 1, requestId: "not-a-uuid")
    XCTAssertEqual(malformedId.failure, .invalid, "the server requires UUID request ids")
    let saved = try await api.saveMap(imported.mapId, draft: edited, expectedRevision: 1, requestId: firstRequest).get()
    XCTAssertEqual(saved.revision, 2)
    let replay = try await api.saveMap(imported.mapId, draft: edited, expectedRevision: 1, requestId: firstRequest).get()
    XCTAssertEqual(replay.revision, 2, "lost-response retry is replayed")
    let stale = await api.saveMap(imported.mapId, draft: edited, expectedRevision: 1, requestId: UUID().uuidString.lowercased())
    XCTAssertEqual(stale.failure, .conflict)
    var tooLong = edited
    tooLong.nodes[0].label = String(repeating: "あ", count: 121)
    let rejected = await api.saveMap(imported.mapId, draft: tooLong, expectedRevision: 2, requestId: UUID().uuidString.lowercased())
    XCTAssertEqual(rejected.failure, .invalid)
    _ = try await api.deleteMap(imported.mapId).get()
    let gone = await api.getMap(imported.mapId)
    XCTAssertEqual(gone.failure, .notFound)
  }

  /// An external agent writes through MCP; the library pulls it in as confirmed map data.
  func testMcpCommentArrivesAsConfirmedData() async throws {
    guard let mcpToken = ProcessInfo.processInfo.environment["MYBRAIN_IT_MCP_TOKEN"] else { throw XCTSkip("MYBRAIN_IT_MCP_TOKEN not set") }
    let lib = library()
    let id = lib.createCanvas()
    let editor = IdeaMapEditor(draft: try XCTUnwrap(lib.activeDraft))
    editor.onDraftChange = { lib.storeDraft($0, for: id) }
    editor.startTheme("MCP連携")
    await lib.syncCanvas(id)
    let entry = try XCTUnwrap(lib.entries.first { $0.id == id })
    let mapId = try XCTUnwrap(entry.remoteMapId)

    var request = URLRequest(url: baseURL.appendingPathComponent("mcp"))
    request.httpMethod = "POST"
    request.setValue("Bearer \(mcpToken)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
    let call: [String: Any] = ["jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": [
      "name": "add_node_comment",
      "arguments": ["mapId": mapId, "nodeId": "root", "expectedRevision": try XCTUnwrap(entry.remoteRevision),
                    "body": "最初に検証すべき前提は？", "commenterLabel": "Agent", "scope": "mcp"],
    ]]
    request.httpBody = try JSONSerialization.data(withJSONObject: call)
    let (data, response) = try await URLSessionTransport().send(request)
    XCTAssertEqual(response.statusCode, 200)
    let result = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertNil(result["error"], "MCP call failed")
    XCTAssertNotEqual((result["result"] as? [String: Any])?["isError"] as? Bool, true)

    await lib.handle(MapChangeEvent(id: 1, reason: "mcp:add_node_comment", mapId: mapId, revision: nil))
    let questions = try XCTUnwrap(lib.draft(for: id)).nodeComments.filter { $0.isMcp && $0.nodeId == "root" }
    XCTAssertEqual(questions.map(\.body), ["最初に検証すべき前提は？"])
    XCTAssertEqual(lib.activeDraft?.nodeComments.count, 1, "the open canvas is replaced with the confirmed data")
    XCTAssertGreaterThan(try XCTUnwrap(lib.entries.first { $0.id == id }?.remoteRevision), 1)
    await lib.deleteCanvas(id)
    let gone = await client().getMap(mapId)
    XCTAssertEqual(gone.failure, .notFound)
  }
}
