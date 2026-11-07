import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import MyBrainKit

/// In-memory stand-in for apps/server-rs with the semantics the client depends on: idempotent
/// imports by `import_id`, optimistic `expected_revision` (409), `request_id` replays, soft delete
/// (404 afterwards) and bearer auth. Unit tests use it; IntegrationTests hit the real server.
final class FakeBackend: HTTPTransport, @unchecked Sendable {
  struct StoredMap { var id: String; var importId: String?; var draft: LocalIdeaMapDraft; var revision: Int; var requestIds: Set<String> = [] }

  private let lock = NSLock()
  private var maps: [String: StoredMap] = [:]
  private(set) var requests: [URLRequest] = []
  var offline = false
  var requiredToken: String? = "secret-token"
  var forcedStatus: [String: Int] = [:]

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    try handle(request)
  }

  private func handle(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
    lock.lock()
    defer { lock.unlock() }
    requests.append(request)
    if offline { throw URLError(.notConnectedToInternet) }
    let path = request.url!.path
    let method = request.httpMethod ?? "GET"
    if let status = forcedStatus["\(method) \(path)"] { return respond(request, status, ["error_code": "FORCED"]) }
    if let token = requiredToken, path != "/v1/healthz", request.value(forHTTPHeaderField: "Authorization") != "Bearer \(token)" {
      return respond(request, 401, ["error_code": "AUTH_REQUIRED"])
    }
    let body = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
    switch (method, path) {
    case ("GET", "/v1/healthz"):
      return respond(request, 200, ["status": "ok", "schema_version": "ai.v1"])
    case ("GET", "/v1/maps"):
      let list = maps.values.sorted { $0.id < $1.id }.map { map -> [String: Any] in
        var summary: [String: Any] = ["id": map.id, "title": map.draft.theme, "revision": map.revision,
                                      "updated_at": "2026-11-07T00:00:00.000Z", "selected_prompt_action_id": "customer_profile"]
        if let importId = map.importId { summary["import_client_id"] = importId }
        return summary
      }
      return respond(request, 200, ["maps": list])
    case ("POST", "/v1/maps:import-local-draft"):
      guard let draft = decodeDraft(body["draft"]) else { return respond(request, 400, [:]) }
      let importId = body["import_id"] as? String
      if let existing = maps.values.first(where: { $0.importId != nil && $0.importId == importId }) {
        return respond(request, 201, ["map_id": existing.id, "revision": existing.revision])
      }
      let id = UUID().uuidString.lowercased()
      maps[id] = StoredMap(id: id, importId: importId, draft: draft, revision: 1)
      return respond(request, 201, ["map_id": id, "revision": 1])
    default:
      break
    }
    let parts = path.split(separator: "/").map(String.init)
    guard parts.count == 3, parts[0] == "v1", parts[1] == "maps" else { return respond(request, 404, [:]) }
    let id = parts[2]
    guard var map = maps[id] else { return respond(request, 404, ["error_code": "NOT_FOUND"]) }
    switch method {
    case "GET":
      return respond(request, 200, document(map))
    case "PUT":
      guard let draft = decodeDraft(body["draft"]) else { return respond(request, 400, [:]) }
      if let requestId = body["request_id"] as? String, UUID(uuidString: requestId) == nil { return respond(request, 400, ["error_code": "REQUEST_INVALID"]) }
      if let requestId = body["request_id"] as? String, map.requestIds.contains(requestId) {
        return respond(request, 200, ["map": ["id": map.id, "revision": map.revision]])
      }
      if let expected = body["expected_revision"] as? Int, expected != map.revision { return respond(request, 409, ["error_code": "REVISION_CONFLICT"]) }
      map.draft = draft
      map.revision += 1
      if let requestId = body["request_id"] as? String { map.requestIds.insert(requestId) }
      maps[id] = map
      return respond(request, 200, document(map))
    case "DELETE":
      maps[id] = nil
      return respond(request, 204, nil)
    default:
      return respond(request, 405, [:])
    }
  }

  // MARK: Test helpers

  func seed(_ draft: LocalIdeaMapDraft, importId: String? = nil) -> String {
    lock.lock(); defer { lock.unlock() }
    let id = UUID().uuidString.lowercased()
    maps[id] = StoredMap(id: id, importId: importId, draft: draft, revision: 1)
    return id
  }

  /// Simulates another surface (web/desktop/MCP) writing the map.
  func externalUpdate(_ id: String, _ change: (inout LocalIdeaMapDraft) -> Void) {
    lock.lock(); defer { lock.unlock() }
    guard var map = maps[id] else { return }
    change(&map.draft)
    map.revision += 1
    maps[id] = map
  }

  func externalDelete(_ id: String) {
    lock.lock(); defer { lock.unlock() }
    maps[id] = nil
  }

  func stored(_ id: String) -> StoredMap? {
    lock.lock(); defer { lock.unlock() }
    return maps[id]
  }

  var allMaps: [StoredMap] {
    lock.lock(); defer { lock.unlock() }
    return Array(maps.values)
  }

  func requests(_ method: String, _ prefix: String) -> [URLRequest] {
    lock.lock(); defer { lock.unlock() }
    return requests.filter { $0.httpMethod == method && $0.url!.path.hasPrefix(prefix) }
  }

  // MARK: Encoding

  private func decodeDraft(_ value: Any?) -> LocalIdeaMapDraft? {
    guard let value, let data = try? JSONSerialization.data(withJSONObject: value),
          let draft = try? JSONDecoder().decode(LocalIdeaMapDraft.self, from: data), isValidDraft(draft) else { return nil }
    return draft
  }

  /// Encodes the stored draft the way the server persists it (DB ids, upper-case enums, rich content).
  private func document(_ map: StoredMap) -> [String: Any] {
    let dbId: (String) -> String = { "db-\($0)" }
    let nodes: [[String: Any]] = map.draft.nodes.map { node in
      var rich: [String: Any] = ["position": (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(node.position))) ?? [:]]
      if let markdown = node.markdownContent { rich["body"] = markdown.body; rich["updatedAt"] = markdown.updatedAt }
      if let value = node.displayLabel { rich["displayLabel"] = value }
      if let value = node.tone { rich["tone"] = value.rawValue }
      if let value = node.icon { rich["icon"] = value }
      if let value = node.subitems, !value.isEmpty { rich["subitems"] = value }
      var row: [String: Any] = [
        "id": dbId(node.id), "local_id": node.id, "label": node.label,
        "type": (node.type ?? (node.parentId == nil ? .root : .idea)).rawValue.uppercased(),
        "description": node.description ?? "", "rich_content_json": rich, "position_x": 0, "position_y": 0,
        "collapsed": false, "created_by": node.createdBy.rawValue.uppercased(),
      ]
      row["parent_id"] = node.parentId.map(dbId) ?? NSNull()
      return row
    }
    let edges: [[String: Any]] = map.draft.connections.map {
      ["id": "db-\($0.id)", "local_id": $0.id, "source_node_id": dbId($0.sourceNodeId), "target_node_id": dbId($0.targetNodeId), "type": "CUSTOM", "state": "ACCEPTED", "created_by": "USER"]
    }
    let comments: [[String: Any]] = map.draft.nodeComments.map {
      ["id": "db-\($0.id)", "local_id": $0.id, "node_id": dbId($0.nodeId), "body": $0.body, "commenter_label": $0.commenterLabel,
       "scope": $0.scope, "created_by": ($0.createdBy ?? .user).rawValue.uppercased(), "created_at": $0.createdAt ?? "2026-11-07T00:00:00.000Z",
       "created_at_label": $0.createdAtLabel]
    }
    return [
      "map": ["id": map.id, "title": map.draft.theme, "selected_node_id": dbId(map.draft.selectedNodeId),
              "selected_prompt_action_id": map.draft.selectedPromptActionId.rawValue, "revision": map.revision,
              "updated_at": "2026-11-07T00:00:00.000Z"],
      "nodes": nodes, "edges": edges, "node_comments": comments,
    ]
  }

  private func respond(_ request: URLRequest, _ status: Int, _ body: Any?) -> (Data, HTTPURLResponse) {
    let data = body.flatMap { try? JSONSerialization.data(withJSONObject: $0) } ?? Data()
    return (data, HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!)
  }
}
