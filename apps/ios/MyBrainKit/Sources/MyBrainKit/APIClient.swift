import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// Swift counterpart of `HttpPersistenceClient` (apps/web/src/lib/persistence.ts) for the Rust
// backend's `/v1/*` REST surface. Status mapping matches the web client (409 → conflict,
// 413 → too_large, 400/422 → invalid, everything else → unavailable) plus an explicit
// `unauthorized` so the app can send the user to the connection settings. Request bodies, tokens
// and user thinking themes are never logged.

public struct RemoteMapRef: Codable, Equatable, Hashable, Sendable {
  public var mapId: String
  public var revision: Int?
  public init(mapId: String, revision: Int?) { self.mapId = mapId; self.revision = revision }
}

public struct RemoteMapSummary: Equatable, Sendable {
  public var id: String
  public var importId: String?
  public var title: String
  public var revision: Int
  public var updatedAt: String
}

public struct LoadedRemoteMap: Equatable, Sendable {
  public var draft: LocalIdeaMapDraft
  public var remote: RemoteMapRef
  public var updatedAt: String?
}

public enum APIFailure: Error, Equatable, Sendable {
  case unavailable, unauthorized, conflict, invalid, tooLarge, notFound
}

public enum SyncStatus: String, Equatable, Sendable {
  case idle, syncing, synced, failed, conflict, unconfigured, invalid, tooLarge, unauthorized
}

public protocol HTTPTransport: Sendable {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionTransport: HTTPTransport {
  let session: URLSession
  public init(session: URLSession = .shared) { self.session = session }

  public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    try await withCheckedThrowingContinuation { continuation in
      let task = session.dataTask(with: request) { data, response, error in
        if let error { continuation.resume(throwing: error); return }
        guard let http = response as? HTTPURLResponse else {
          continuation.resume(throwing: URLError(.badServerResponse)); return
        }
        continuation.resume(returning: (data ?? Data(), http))
      }
      task.resume()
    }
  }
}

public struct ServerHealth: Equatable, Sendable {
  public var reachable: Bool
  public var authenticated: Bool
  public var schemaVersion: String?
}

public final class MyBrainAPIClient: @unchecked Sendable {
  public static let defaultSubject = "local|default"
  public static let requestTimeout: TimeInterval = 15

  public let baseURL: URL
  private let tokenProvider: @Sendable () -> String?
  private let transport: HTTPTransport
  private let subject: String

  public init(baseURL: URL, tokenProvider: @escaping @Sendable () -> String?, transport: HTTPTransport = URLSessionTransport(),
              subject: String = MyBrainAPIClient.defaultSubject) {
    self.baseURL = baseURL
    self.tokenProvider = tokenProvider
    self.transport = transport
    self.subject = subject
  }

  /// Builds a request with the same headers the web client sends: JSON content type and either a
  /// bearer token or, without one, the trusted-header subject (accepted only when the server enables it).
  public func makeRequest(_ path: String, method: String, body: Data? = nil, accept: String = "application/json") -> URLRequest {
    let trimmedBase = baseURL.absoluteString.hasSuffix("/") ? String(baseURL.absoluteString.dropLast()) : baseURL.absoluteString
    var request = URLRequest(url: URL(string: trimmedBase + path)!)
    request.httpMethod = method
    request.timeoutInterval = MyBrainAPIClient.requestTimeout
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(accept, forHTTPHeaderField: "Accept")
    if let token = tokenProvider()?.trimmingCharacters(in: .whitespacesAndNewlines), !token.isEmpty {
      request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    } else {
      request.setValue(subject, forHTTPHeaderField: "x-ideamap-subject")
    }
    return request
  }

  private func perform(_ path: String, method: String, json: Any? = nil) async -> (Data, Int)? {
    var body: Data?
    if let json { body = try? JSONSerialization.data(withJSONObject: json) }
    do {
      let (data, response) = try await transport.send(makeRequest(path, method: method, body: body))
      return (data, response.statusCode)
    } catch {
      return nil
    }
  }

  private func failure(for status: Int?) -> APIFailure {
    switch status {
    case 401, 403: return .unauthorized
    case 404: return .notFound
    case 409: return .conflict
    case 413: return .tooLarge
    case 400, 422: return .invalid
    default: return .unavailable
    }
  }

  private static func encodePath(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? value
  }

  public func health() async -> ServerHealth {
    guard let (data, status) = await perform("/v1/healthz", method: "GET"), status == 200 else {
      return ServerHealth(reachable: false, authenticated: false, schemaVersion: nil)
    }
    let schema = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["schema_version"] as? String
    // healthz is unauthenticated, so probe an authenticated read to report token problems up front.
    let probe = await perform("/v1/maps", method: "GET")
    return ServerHealth(reachable: true, authenticated: probe?.1 == 200, schemaVersion: schema)
  }

  public func listMaps() async -> Result<[RemoteMapSummary], APIFailure> {
    guard let (data, status) = await perform("/v1/maps", method: "GET") else { return .failure(.unavailable) }
    guard (200..<300).contains(status) else { return .failure(failure(for: status)) }
    guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let maps = object["maps"] as? [Any] else { return .failure(.unavailable) }
    return .success(maps.compactMap(PersistedMapMapper.summary))
  }

  public func getMap(_ mapId: String) async -> Result<LoadedRemoteMap, APIFailure> {
    guard let (data, status) = await perform("/v1/maps/\(MyBrainAPIClient.encodePath(mapId))", method: "GET") else {
      return .failure(.unavailable)
    }
    guard (200..<300).contains(status) else { return .failure(failure(for: status)) }
    guard let object = try? JSONSerialization.jsonObject(with: data),
          let loaded = PersistedMapMapper.loadedMap(object) else { return .failure(.unavailable) }
    return .success(loaded)
  }

  private func draftJSON(_ draft: LocalIdeaMapDraft) -> Any? {
    guard let data = try? JSONEncoder().encode(draft) else { return nil }
    return try? JSONSerialization.jsonObject(with: data)
  }

  public func importLocalDraft(_ draft: LocalIdeaMapDraft, importId: String?) async -> Result<RemoteMapRef, APIFailure> {
    guard draftFitsRequest(draft) else { return .failure(.tooLarge) }
    guard let json = draftJSON(draft) else { return .failure(.invalid) }
    var body: [String: Any] = ["draft": json]
    if let importId { body["import_id"] = importId }
    guard let (data, status) = await perform("/v1/maps:import-local-draft", method: "POST", json: body) else {
      return .failure(.unavailable)
    }
    guard (200..<300).contains(status) else { return .failure(failure(for: status)) }
    guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let mapId = object["map_id"] as? String else { return .failure(.unavailable) }
    return .success(RemoteMapRef(mapId: mapId, revision: PersistedMapMapper.int(object["revision"])))
  }

  public func saveMap(_ mapId: String, draft: LocalIdeaMapDraft, expectedRevision: Int?, requestId: String?) async -> Result<RemoteMapRef, APIFailure> {
    guard draftFitsRequest(draft) else { return .failure(.tooLarge) }
    guard let json = draftJSON(draft) else { return .failure(.invalid) }
    var body: [String: Any] = ["draft": json]
    if let expectedRevision { body["expected_revision"] = expectedRevision }
    if let requestId { body["request_id"] = requestId }
    guard let (data, status) = await perform("/v1/maps/\(MyBrainAPIClient.encodePath(mapId))", method: "PUT", json: body) else {
      return .failure(.unavailable)
    }
    guard (200..<300).contains(status) else { return .failure(failure(for: status)) }
    guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let map = object["map"] as? [String: Any], let id = map["id"] as? String else { return .failure(.unavailable) }
    return .success(RemoteMapRef(mapId: id, revision: PersistedMapMapper.int(map["revision"])))
  }

  /// 404 counts as success: the map is already gone (matches the web client).
  public func deleteMap(_ mapId: String) async -> Result<Void, APIFailure> {
    guard let (_, status) = await perform("/v1/maps/\(MyBrainAPIClient.encodePath(mapId))", method: "DELETE") else {
      return .failure(.unavailable)
    }
    if (200..<300).contains(status) || status == 404 { return .success(()) }
    return .failure(failure(for: status))
  }

  public func eventsRequest() -> URLRequest {
    var request = makeRequest("/v1/maps/events", method: "GET", accept: "text/event-stream")
    request.timeoutInterval = 24 * 60 * 60
    return request
  }
}
