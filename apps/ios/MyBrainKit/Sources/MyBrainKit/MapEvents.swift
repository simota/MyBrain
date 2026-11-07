import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// Server-sent `maps_changed` events from `GET /v1/maps/events` (apps/server-rs/src/events.rs).
// MCP writes (reason `mcp:*`), other surfaces' saves, and deletes all arrive here; the library
// reacts by re-listing maps so MCP-originated content lands as confirmed map data.

public struct MapChangeEvent: Equatable, Sendable {
  public var id: Int
  public var reason: String
  public var mapId: String?
  public var revision: Int?

  public var isMcp: Bool { reason.hasPrefix("mcp:") }

  /// Parses an event's `data:` payload; unparsable data becomes a generic, non-sensitive event.
  public static func parse(_ data: String) -> MapChangeEvent {
    if let object = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
       object["type"] as? String == "maps_changed", let reason = object["reason"] as? String {
      return MapChangeEvent(id: PersistedMapMapper.int(object["id"]) ?? 0, reason: reason,
                            mapId: object["map_id"] as? String, revision: PersistedMapMapper.int(object["revision"]))
    }
    return MapChangeEvent(id: 0, reason: "unknown", mapId: nil, revision: nil)
  }
}

/// Incremental `text/event-stream` decoder with the same rules as the web reader: events are
/// dispatched on a blank line, only `maps_changed` is surfaced, comments/keep-alives are ignored,
/// and an oversized unterminated line aborts the stream.
public struct SSEDecoder: Sendable {
  public static let maxBufferBytes = 262_144
  private var buffer: [UInt8] = []
  private var eventName = ""
  private var dataLines: [String] = []

  public init() {}

  public enum Output: Equatable, Sendable { case event(MapChangeEvent), overflow }

  public mutating func feed(_ byte: UInt8) -> Output? {
    if byte != UInt8(ascii: "\n") {
      buffer.append(byte)
      return buffer.count > SSEDecoder.maxBufferBytes ? .overflow : nil
    }
    var line = String(decoding: buffer, as: UTF8.self)
    buffer.removeAll(keepingCapacity: true)
    if line.hasSuffix("\r") { line.removeLast() }
    return consume(line: line)
  }

  public mutating func feed<S: Sequence>(_ bytes: S) -> [Output] where S.Element == UInt8 {
    bytes.compactMap { feed($0) }
  }

  private mutating func consume(line: String) -> Output? {
    if line.isEmpty {
      defer { eventName = ""; dataLines = [] }
      if eventName == "maps_changed" && !dataLines.isEmpty {
        return .event(MapChangeEvent.parse(dataLines.joined(separator: "\n")))
      }
      return nil
    }
    if line.hasPrefix("event:") {
      eventName = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
    } else if line.hasPrefix("data:") {
      var value = String(line.dropFirst(5))
      if value.hasPrefix(" ") { value.removeFirst() }
      dataLines.append(value)
    }
    return nil
  }
}

#if canImport(Darwin)
/// Long-lived subscription that reconnects 3 s after a drop (with freshly resolved auth headers).
public final class MapEventSubscription: @unchecked Sendable {
  private var task: Task<Void, Never>?

  public init(client: @escaping @Sendable () -> MyBrainAPIClient?, session: URLSession = .shared,
              onEvent: @escaping @Sendable (MapChangeEvent) -> Void) {
    task = Task.detached(priority: .utility) {
      while !Task.isCancelled {
        if let client = client() {
          do {
            let (bytes, response) = try await session.bytes(for: client.eventsRequest())
            if let http = response as? HTTPURLResponse, http.statusCode == 200,
               (http.value(forHTTPHeaderField: "Content-Type") ?? "").contains("text/event-stream") {
              var decoder = SSEDecoder()
              for try await byte in bytes {
                if Task.isCancelled { break }
                switch decoder.feed(byte) {
                case .event(let event)?: onEvent(event)
                case .overflow?: throw URLError(.dataLengthExceedsMaximum)
                case nil: break
                }
              }
            }
          } catch {
            // Dropped or refused: retry below without surfacing details (they may include URLs).
          }
        }
        try? await Task.sleep(nanoseconds: 3_000_000_000)
      }
    }
  }

  public func cancel() {
    task?.cancel()
    task = nil
  }

  deinit { task?.cancel() }
}
#endif
