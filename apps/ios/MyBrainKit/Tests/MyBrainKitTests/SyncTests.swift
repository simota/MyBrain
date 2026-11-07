import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import MyBrainKit

private func startedDraft(_ theme: String = "テーマ") -> LocalIdeaMapDraft {
  var draft = blankDraft(title: theme)
  draft.hasStarted = true
  draft.nodes[0].markdownContent = .empty
  return draft
}

final class APIClientTests: XCTestCase {
  private let base = URL(string: "http://localhost:8787")!

  func testSendsBearerTokenOrTrustedSubjectHeader() {
    let withToken = MyBrainAPIClient(baseURL: base, tokenProvider: { " abc " }).makeRequest("/v1/maps", method: "GET")
    XCTAssertEqual(withToken.value(forHTTPHeaderField: "Authorization"), "Bearer abc")
    XCTAssertNil(withToken.value(forHTTPHeaderField: "x-ideamap-subject"))
    XCTAssertEqual(withToken.value(forHTTPHeaderField: "Content-Type"), "application/json")
    let anonymous = MyBrainAPIClient(baseURL: URL(string: "http://localhost:8787/")!, tokenProvider: { nil }).makeRequest("/v1/maps", method: "GET")
    XCTAssertNil(anonymous.value(forHTTPHeaderField: "Authorization"))
    XCTAssertEqual(anonymous.value(forHTTPHeaderField: "x-ideamap-subject"), "local|default")
    XCTAssertEqual(anonymous.url?.absoluteString, "http://localhost:8787/v1/maps")
    XCTAssertEqual(anonymous.timeoutInterval, 15)
  }

  func testSaveBodyMatchesTheServerContract() async throws {
    let backend = FakeBackend()
    let client = MyBrainAPIClient(baseURL: base, tokenProvider: { "secret-token" }, transport: backend)
    let imported = try await client.importLocalDraft(startedDraft(), importId: "local-1").get()
    XCTAssertEqual(imported.revision, 1)
    let saved = try await client.saveMap(imported.mapId, draft: startedDraft("改名"), expectedRevision: 1, requestId: "00000000-0000-4000-8000-000000000001").get()
    XCTAssertEqual(saved.revision, 2)
    let put = try XCTUnwrap(backend.requests("PUT", "/v1/maps/").last)
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(put.httpBody)) as? [String: Any])
    XCTAssertEqual(Set(body.keys), ["draft", "expected_revision", "request_id"])
    XCTAssertEqual(body["expected_revision"] as? Int, 1)
    let replay = try await client.saveMap(imported.mapId, draft: startedDraft("改名"), expectedRevision: 1, requestId: "00000000-0000-4000-8000-000000000001").get()
    XCTAssertEqual(replay.revision, 2, "same request id is replayed, not conflicted")
  }

  func testStatusMapping() async {
    let backend = FakeBackend()
    let client = MyBrainAPIClient(baseURL: base, tokenProvider: { "wrong" }, transport: backend)
    let unauthorized = await client.listMaps()
    XCTAssertEqual(unauthorized.failure, .unauthorized)
    backend.requiredToken = nil
    let id = backend.seed(startedDraft())
    let conflict = await client.saveMap(id, draft: startedDraft(), expectedRevision: 5, requestId: "00000000-0000-4000-8000-000000000002")
    XCTAssertEqual(conflict.failure, .conflict)
    backend.forcedStatus["PUT /v1/maps/\(id)"] = 413
    let tooLarge = await client.saveMap(id, draft: startedDraft(), expectedRevision: 1, requestId: "00000000-0000-4000-8000-000000000003")
    XCTAssertEqual(tooLarge.failure, .tooLarge)
    backend.forcedStatus["PUT /v1/maps/\(id)"] = 422
    let invalid = await client.saveMap(id, draft: startedDraft(), expectedRevision: 1, requestId: "00000000-0000-4000-8000-000000000004")
    XCTAssertEqual(invalid.failure, .invalid)
    backend.offline = true
    let offline = await client.getMap(id)
    XCTAssertEqual(offline.failure, .unavailable)
    backend.offline = false
    backend.externalDelete(id)
    let deleted = await client.deleteMap(id)
    XCTAssertNil(deleted.failure, "404 on delete counts as already deleted")
  }

  func testHealthReportsAuthentication() async {
    let backend = FakeBackend()
    let good = await MyBrainAPIClient(baseURL: base, tokenProvider: { "secret-token" }, transport: backend).health()
    XCTAssertEqual(good, ServerHealth(reachable: true, authenticated: true, schemaVersion: "ai.v1"))
    let bad = await MyBrainAPIClient(baseURL: base, tokenProvider: { nil }, transport: backend).health()
    XCTAssertEqual(bad, ServerHealth(reachable: true, authenticated: false, schemaVersion: "ai.v1"))
    backend.offline = true
    let down = await MyBrainAPIClient(baseURL: base, tokenProvider: { nil }, transport: backend).health()
    XCTAssertFalse(down.reachable)
  }
}

extension Result {
  var failure: Failure? { if case .failure(let error) = self { return error } else { return nil } }
}

final class SSEDecoderTests: XCTestCase {
  func testDispatchesMapsChangedOnBlankLineAndIgnoresComments() {
    var decoder = SSEDecoder()
    let stream = ": connected\n\nevent: maps_changed\r\nid: 7\r\ndata: {\"type\":\"maps_changed\",\"id\":7,\"reason\":\"mcp:add_nodes\",\"map_id\":\"m\",\"revision\":3}\r\n\r\n: keepalive\n\nevent: other\ndata: {}\n\n"
    let outputs = decoder.feed(Array(stream.utf8))
    XCTAssertEqual(outputs, [.event(MapChangeEvent(id: 7, reason: "mcp:add_nodes", mapId: "m", revision: 3))])
    if case .event(let event) = outputs[0] { XCTAssertTrue(event.isMcp) }
  }

  func testJoinsMultiLineDataAndFallsBackToGenericEvent() {
    var decoder = SSEDecoder()
    let outputs = decoder.feed(Array("event: maps_changed\ndata: not\ndata: json\n\n".utf8))
    XCTAssertEqual(outputs, [.event(MapChangeEvent(id: 0, reason: "unknown", mapId: nil, revision: nil))])
  }

  func testOverflowAbortsTheStream() {
    var decoder = SSEDecoder()
    let outputs = decoder.feed([UInt8](repeating: UInt8(ascii: "a"), count: SSEDecoder.maxBufferBytes + 1))
    XCTAssertEqual(outputs.last, .overflow)
  }
}

@MainActor
final class MapSaveQueueTests: XCTestCase {
  override func setUp() async throws { MapSaveQueue.debounceNanoseconds = 10_000_000 }

  private func makeQueue(results: [Result<RemoteMapRef, APIFailure>], calls: @escaping ([(LocalIdeaMapDraft, Int?, String)]) -> Void,
                         statuses: @escaping (SyncStatus) -> Void = { _ in }) -> MapSaveQueue {
    var remaining = results
    var made: [(LocalIdeaMapDraft, Int?, String)] = []
    return MapSaveQueue(
      revision: 1, confirmed: nil, attempt: nil,
      save: { draft, revision, requestId in
        made.append((draft, revision, requestId))
        calls(made)
        return remaining.isEmpty ? .success(RemoteMapRef(mapId: "m", revision: (revision ?? 0) + 1)) : remaining.removeFirst()
      },
      onAttempt: { _ in }, onSaved: { _, _ in }, onStatus: statuses
    )
  }

  func testDebouncesRapidEditsIntoOneSave() async throws {
    var calls: [(LocalIdeaMapDraft, Int?, String)] = []
    let queue = makeQueue(results: [], calls: { calls = $0 })
    for index in 0..<5 { queue.enqueue(startedDraft("v\(index)")) }
    try await Task.sleep(nanoseconds: 100_000_000)
    XCTAssertEqual(calls.count, 1)
    XCTAssertEqual(calls[0].0.theme, "v4")
    XCTAssertEqual(queue.revision, 2)
    XCTAssertFalse(queue.dirty)
  }

  func testRetriesTheSameAttemptWithTheSameRequestIdAfterAFailure() async {
    var calls: [(LocalIdeaMapDraft, Int?, String)] = []
    var statuses: [SyncStatus] = []
    let queue = makeQueue(results: [.failure(.unavailable)], calls: { calls = $0 }, statuses: { statuses.append($0) })
    queue.enqueue(startedDraft("a"))
    await queue.flush()
    XCTAssertEqual(statuses.last, .failed)
    XCTAssertTrue(queue.dirty)
    queue.enqueue(startedDraft("b"))
    await queue.flush()
    XCTAssertEqual(calls.count, 3)
    XCTAssertEqual(calls[0].2, calls[1].2, "the lost attempt is retried with its original request id")
    XCTAssertEqual(calls[1].0.theme, "a")
    XCTAssertEqual(calls[2].0.theme, "b")
    XCTAssertEqual(statuses.last, .synced)
  }

  func testConflictBlocksUntilResolved() async {
    var calls: [(LocalIdeaMapDraft, Int?, String)] = []
    var statuses: [SyncStatus] = []
    let queue = makeQueue(results: [.failure(.conflict)], calls: { calls = $0 }, statuses: { statuses.append($0) })
    queue.enqueue(startedDraft("a"))
    await queue.flush()
    XCTAssertTrue(queue.blocked)
    queue.enqueue(startedDraft("b"))
    await queue.flush()
    XCTAssertEqual(calls.count, 1, "a blocked queue does not resend")
    queue.resolveConflict(confirmed: startedDraft("server"), revision: 9)
    XCTAssertFalse(queue.blocked)
    XCTAssertEqual(statuses.last, .synced)
  }

  func testInvalidPayloadIsDroppedAndNotRetried() async {
    var calls: [(LocalIdeaMapDraft, Int?, String)] = []
    let queue = makeQueue(results: [.failure(.invalid)], calls: { calls = $0 })
    queue.enqueue(startedDraft("bad"))
    await queue.flush()
    queue.enqueue(startedDraft("bad"))
    await queue.flush()
    XCTAssertEqual(calls.count, 1)
    queue.enqueue(startedDraft("fixed"))
    await queue.flush()
    XCTAssertEqual(calls.count, 2)
  }
}

@MainActor
final class CanvasLibraryTests: XCTestCase {
  private var backend: FakeBackend!
  private var storage: InMemoryCanvasStorage!
  private var configured = true

  override func setUp() async throws {
    MapSaveQueue.debounceNanoseconds = 5_000_000
    backend = FakeBackend()
    storage = InMemoryCanvasStorage()
    configured = true
  }

  private func makeLibrary() -> CanvasLibrary {
    let backend = backend!
    return CanvasLibrary(storage: storage, client: { [unowned self] in
      self.configured ? MyBrainAPIClient(baseURL: URL(string: "http://localhost:8787")!, tokenProvider: { "secret-token" }, transport: backend) : nil
    })
  }

  private func settle() async throws { try await Task.sleep(nanoseconds: 60_000_000) }

  /// Creates a canvas, enters its theme through an editor (as the UI does) and waits for the sync.
  private func createStarted(_ library: CanvasLibrary, theme: String = "新規事業") async throws -> (String, IdeaMapEditor) {
    let id = library.createCanvas()
    let editor = IdeaMapEditor(draft: try XCTUnwrap(library.activeDraft))
    editor.onDraftChange = { library.storeDraft($0, for: id) }
    editor.startTheme(theme)
    await library.syncCanvas(id)
    return (id, editor)
  }

  func testNewCanvasIsLocalUntilItsThemeStartsThenImportsIdempotently() async throws {
    let library = makeLibrary()
    let id = library.createCanvas()
    XCTAssertTrue(library.activeIsPending)
    await library.retryPending()
    XCTAssertTrue(backend.requests("POST", "/v1/maps:import").isEmpty, "a canvas without a theme is never sent")
    let editor = IdeaMapEditor(draft: try XCTUnwrap(library.activeDraft))
    editor.onDraftChange = { library.storeDraft($0, for: id) }
    editor.startTheme("顧客探索")
    await library.syncCanvas(id)
    let entry = try XCTUnwrap(library.entries.first { $0.id == id })
    XCTAssertFalse(library.activeIsPending)
    XCTAssertNotNil(entry.remoteMapId)
    XCTAssertEqual(entry.remoteRevision, 1)
    XCTAssertFalse(entry.dirty)
    XCTAssertEqual(library.status(for: id), .synced)
    XCTAssertEqual(backend.stored(entry.remoteMapId!)?.importId, id)
    XCTAssertEqual(backend.stored(entry.remoteMapId!)?.draft.theme, "顧客探索")
  }

  func testCancellingAPendingCanvasDiscardsItWithoutServerCalls() async throws {
    let library = makeLibrary()
    library.createCanvas()
    library.goHome()
    try await settle()
    XCTAssertTrue(library.canvases.isEmpty)
    XCTAssertTrue(backend.requests("POST", "/v1/maps:import").isEmpty)
  }

  func testEditsAreSavedWithOptimisticRevision() async throws {
    let library = makeLibrary()
    let (id, editor) = try await createStarted(library)
    editor.addChildNode(label: "顧客")
    try await settle()
    await library.syncCanvas(id)
    let entry = try XCTUnwrap(library.entries.first { $0.id == id })
    XCTAssertEqual(entry.remoteRevision, 2)
    XCTAssertEqual(backend.stored(entry.remoteMapId!)?.draft.nodes.count, 2)
    let put = try XCTUnwrap(backend.requests("PUT", "/v1/maps/").last)
    let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(put.httpBody)) as? [String: Any])
    XCTAssertEqual(body["expected_revision"] as? Int, 1)
  }

  func testOfflineEditsAreKeptOnDeviceAndSyncedLater() async throws {
    let library = makeLibrary()
    let (id, editor) = try await createStarted(library)
    backend.offline = true
    editor.addChildNode(label: "オフライン")
    try await settle()
    XCTAssertEqual(library.status(for: id), .failed)
    XCTAssertEqual(storage.drafts[id]?.nodes.count, 2, "the edit is on disk")
    XCTAssertNotNil(storage.entries.first { $0.id == id }?.saveAttempt, "the attempt and its request id are persisted")
    backend.offline = false
    await library.retryPending()
    let entry = try XCTUnwrap(library.entries.first { $0.id == id })
    XCTAssertFalse(entry.dirty)
    XCTAssertNil(entry.saveAttempt)
    XCTAssertEqual(backend.stored(entry.remoteMapId!)?.draft.nodes.count, 2)
  }

  func testRestartResumesAnInterruptedImportWithoutDuplicating() async throws {
    configured = true
    let library = makeLibrary()
    let id = library.createCanvas()
    var draft = try XCTUnwrap(library.activeDraft)
    draft.hasStarted = true
    backend.offline = true
    library.storeDraft(draft, for: id)
    try await settle()
    // The app is killed; a new process loads the same storage.
    backend.offline = false
    let restarted = makeLibrary()
    await restarted.retryPending()
    await restarted.retryPending()
    XCTAssertEqual(backend.allMaps.count, 1)
    XCTAssertEqual(restarted.entries.first?.remoteMapId, backend.allMaps.first?.id)
  }

  func testRefreshAddsRemoteMapsAndUpdatesCleanActiveCanvas() async throws {
    let library = makeLibrary()
    let remoteId = backend.seed(startedDraft("Webで作成"))
    await library.refreshRemoteMaps()
    XCTAssertEqual(library.canvases.map(\.title), ["Webで作成"])
    await library.openCanvas(remoteId)
    XCTAssertEqual(library.activeCanvasId, remoteId)
    let version = library.activeDraftVersion
    backend.externalUpdate(remoteId) { $0.nodeComments.append(NodeComment(id: "mcp-1", nodeId: "root", body: "MCPの問い", commenterLabel: "MCP", createdAtLabel: "x", createdAt: "2026-11-07T00:00:00.000Z", scope: "mcp", createdBy: .ai)) }
    await library.handle(MapChangeEvent(id: 1, reason: "mcp:add_comment", mapId: remoteId, revision: 2))
    XCTAssertEqual(library.lastMcpChange?.reason, "mcp:add_comment")
    XCTAssertEqual(library.activeDraftVersion, version + 1)
    XCTAssertEqual(library.activeDraft?.nodeComments.first?.body, "MCPの問い")
  }

  func testRemoteChangesNeverOverwriteUnsyncedLocalEdits() async throws {
    let library = makeLibrary()
    let (id, editor) = try await createStarted(library)
    let remoteId = try XCTUnwrap(library.entries.first?.remoteMapId)
    backend.offline = true
    editor.editDescription("root", "ローカル編集")
    try await settle()
    backend.offline = false
    backend.externalUpdate(remoteId) { $0.theme = "他所の編集" }
    await library.refreshRemoteMaps()
    XCTAssertEqual(library.draft(for: id)?.nodes[0].description, "ローカル編集")
    // The pending save now conflicts (revision moved) and blocks instead of clobbering the server.
    await library.syncCanvas(id)
    XCTAssertEqual(library.status(for: id), .conflict)
    XCTAssertEqual(backend.stored(remoteId)?.draft.theme, "他所の編集")
  }

  func testConflictCanBeForkedIntoANewCanvas() async throws {
    let library = makeLibrary()
    let (id, editor) = try await createStarted(library, theme: "元")
    let remoteId = try XCTUnwrap(library.entries.first?.remoteMapId)
    backend.externalUpdate(remoteId) { $0.nodes[0].description = "サーバー版" }
    editor.editDescription("root", "端末版")
    await library.syncCanvas(id)
    XCTAssertEqual(library.status(for: id), .conflict)
    let forked = await library.forkConflictedCanvas(id)
    let forkId = try XCTUnwrap(forked)
    await library.syncCanvas(forkId)
    XCTAssertEqual(library.draft(for: id)?.nodes[0].description, "サーバー版")
    XCTAssertEqual(library.status(for: id), .synced)
    XCTAssertEqual(library.draft(for: forkId)?.nodes[0].description, "端末版")
    XCTAssertEqual(library.draft(for: forkId)?.theme, "元（この端末の版）")
    XCTAssertEqual(backend.allMaps.count, 2)
  }

  func testDeleteSoftDeletesRemotelyAndRetriesWhenOffline() async throws {
    let library = makeLibrary()
    let (id, _) = try await createStarted(library)
    let remoteId = try XCTUnwrap(library.entries.first?.remoteMapId)
    backend.offline = true
    await library.deleteCanvas(id)
    XCTAssertTrue(library.canvases.isEmpty, "hidden immediately")
    XCTAssertEqual(storage.entries.first?.deleted, true, "tombstone persisted for retry")
    backend.offline = false
    await library.retryPending()
    XCTAssertNil(backend.stored(remoteId))
    XCTAssertTrue(library.entries.isEmpty)
  }

  func testCanvasDeletedElsewhereDisappearsWhenClean() async throws {
    let library = makeLibrary()
    _ = try await createStarted(library)
    backend.externalDelete(try XCTUnwrap(library.entries.first?.remoteMapId))
    await library.refreshRemoteMaps()
    XCTAssertTrue(library.canvases.isEmpty)
  }

  func testRenameUpdatesThemeAndRootLabel() async throws {
    let library = makeLibrary()
    let (id, _) = try await createStarted(library)
    await library.renameCanvas(id, to: "  新しい名前 ")
    XCTAssertEqual(library.canvases.first?.title, "新しい名前")
    XCTAssertEqual(library.draft(for: id)?.nodes[0].label, "新しい名前")
    XCTAssertEqual(backend.stored(try XCTUnwrap(library.entries.first?.remoteMapId))?.draft.theme, "新しい名前")
  }

  func testImportCreatesAndSyncsCanvas() async throws {
    let library = makeLibrary()
    let data = try encodeIdeaMapExport(startedDraft("取り込み"))
    XCTAssertEqual(try library.importCanvas(from: data).get(), "取り込み")
    try await settle()
    await library.syncActiveCanvas()
    XCTAssertEqual(backend.allMaps.first?.draft.theme, "取り込み")
    XCTAssertEqual(library.importCanvas(from: Data("{}".utf8)).failure, .unsupportedSchema)
  }

  func testUnconfiguredLibraryWorksLocally() async throws {
    configured = false
    let library = makeLibrary()
    let (id, editor) = try await createStarted(library)
    editor.addChildNode(label: "ローカルのみ")
    XCTAssertEqual(library.status(for: id), .unconfigured)
    XCTAssertEqual(library.draft(for: id)?.nodes.count, 2)
    await library.refreshRemoteMaps()
    XCTAssertEqual(library.libraryStatus, .unconfigured)
    XCTAssertTrue(backend.requests.isEmpty)
  }
}

final class FileCanvasStorageTests: XCTestCase {
  func testRoundTripsAndFlagsUnreadableDraftsForRecovery() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("mybrain-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: directory) }
    let storage = FileCanvasStorage(directory: directory)
    let entry = CanvasIndexEntry(id: "a", title: "A", nodeCount: 1, createdAt: Date(timeIntervalSince1970: 1), updatedAt: Date(timeIntervalSince1970: 2))
    var broken = entry
    broken.id = "b"
    XCTAssertTrue(storage.writeIndex([entry, broken]))
    XCTAssertTrue(storage.writeDraft(startedDraft("A"), id: "a"))
    try Data("{ broken".utf8).write(to: directory.appendingPathComponent("draft-b.json"))
    let loaded = FileCanvasStorage(directory: directory).load()
    XCTAssertEqual(loaded.entries.count, 2)
    XCTAssertEqual(loaded.drafts["a"], startedDraft("A"))
    XCTAssertEqual(loaded.entries.first { $0.id == "b" }?.recovery, true)
    XCTAssertEqual(loaded.recoveryRaw["b"], "{ broken")
    XCTAssertEqual(loaded.entries.first { $0.id == "a" }?.updatedAt, Date(timeIntervalSince1970: 2))
  }
}
