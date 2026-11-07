import Foundation

// On-device persistence for the canvas library (the iOS counterpart of apps/web/src/lib/canvasStorage.ts,
// which uses localStorage). Every canvas is kept locally first so editing works offline and an
// unsynced edit survives app termination; the index carries the sync bookkeeping (remote id,
// revision, the pending import payload and the in-flight save attempt with its request id).
// Files are written atomically and, on iOS, with complete-until-first-unlock data protection.

public struct CanvasIndexEntry: Codable, Equatable, Identifiable, Sendable {
  public var id: String
  public var title: String
  public var nodeCount: Int
  public var createdAt: Date
  public var updatedAt: Date
  public var remoteMapId: String?
  public var remoteRevision: Int?
  public var syncedAt: Date?
  public var dirty: Bool
  public var deleted: Bool
  /// The draft first sent to `import-local-draft`; resent verbatim so a lost response is reconciled.
  public var importDraft: LocalIdeaMapDraft?
  public var saveAttempt: SaveAttempt?
  /// The stored draft could not be read; it is kept as raw text for export instead of being synced.
  public var recovery: Bool

  public init(id: String, title: String, nodeCount: Int, createdAt: Date, updatedAt: Date, remoteMapId: String? = nil,
              remoteRevision: Int? = nil, syncedAt: Date? = nil, dirty: Bool = true, deleted: Bool = false,
              importDraft: LocalIdeaMapDraft? = nil, saveAttempt: SaveAttempt? = nil, recovery: Bool = false) {
    self.id = id
    self.title = title
    self.nodeCount = nodeCount
    self.createdAt = createdAt
    self.updatedAt = updatedAt
    self.remoteMapId = remoteMapId
    self.remoteRevision = remoteRevision
    self.syncedAt = syncedAt
    self.dirty = dirty
    self.deleted = deleted
    self.importDraft = importDraft
    self.saveAttempt = saveAttempt
    self.recovery = recovery
  }
}

public protocol CanvasStoring: AnyObject {
  func load() -> (entries: [CanvasIndexEntry], drafts: [String: LocalIdeaMapDraft], recoveryRaw: [String: String])
  @discardableResult func writeIndex(_ entries: [CanvasIndexEntry]) -> Bool
  @discardableResult func writeDraft(_ draft: LocalIdeaMapDraft, id: String) -> Bool
  func removeDraft(id: String)
  var lastError: String? { get }
}

public final class FileCanvasStorage: CanvasStoring {
  public static let storageErrorMessage = "端末への保存に失敗しました。サーバーへの同期は継続します。念のため「出力」からJSONを保存してください。"

  private let directory: URL
  private let fileManager = FileManager.default
  public private(set) var lastError: String?

  public init(directory: URL) {
    self.directory = directory
  }

  /// `Application Support/MyBrain/canvases` (excluded from iCloud backup: the server holds the copy).
  public static func defaultDirectory() -> URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    return base.appendingPathComponent("MyBrain", isDirectory: true).appendingPathComponent("canvases", isDirectory: true)
  }

  private var indexURL: URL { directory.appendingPathComponent("index.json") }
  private func draftURL(_ id: String) -> URL {
    let safe = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? id
    return directory.appendingPathComponent("draft-\(safe).json")
  }

  private static let encoder: JSONEncoder = {
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .millisecondsSince1970
    encoder.outputFormatting = [.withoutEscapingSlashes]
    return encoder
  }()

  private static let decoder: JSONDecoder = {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .millisecondsSince1970
    return decoder
  }()

  private func ensureDirectory() throws {
    if !fileManager.fileExists(atPath: directory.path) {
      try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
      #if os(iOS)
      var url = directory
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? url.setResourceValues(values)
      #endif
    }
  }

  private func write(_ data: Data, to url: URL) -> Bool {
    do {
      try ensureDirectory()
      #if os(iOS)
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      #else
      try data.write(to: url, options: [.atomic])
      #endif
      lastError = nil
      return true
    } catch {
      lastError = FileCanvasStorage.storageErrorMessage
      return false
    }
  }

  public func load() -> (entries: [CanvasIndexEntry], drafts: [String: LocalIdeaMapDraft], recoveryRaw: [String: String]) {
    guard let data = try? Data(contentsOf: indexURL),
          var entries = try? FileCanvasStorage.decoder.decode([CanvasIndexEntry].self, from: data) else {
      return ([], [:], [:])
    }
    var drafts: [String: LocalIdeaMapDraft] = [:]
    var recoveryRaw: [String: String] = [:]
    for index in entries.indices where !entries[index].deleted {
      let id = entries[index].id
      guard let raw = try? Data(contentsOf: draftURL(id)) else {
        // A synced canvas can be re-fetched; an unsynced one without a body has nothing to recover.
        if entries[index].remoteMapId == nil { entries[index].recovery = true; recoveryRaw[id] = "" }
        continue
      }
      if let draft = try? FileCanvasStorage.decoder.decode(LocalIdeaMapDraft.self, from: raw), isValidDraft(draft) {
        drafts[id] = draft
        entries[index].nodeCount = draft.nodes.count
      } else {
        entries[index].recovery = true
        recoveryRaw[id] = String(decoding: raw, as: UTF8.self)
      }
    }
    return (entries, drafts, recoveryRaw)
  }

  @discardableResult public func writeIndex(_ entries: [CanvasIndexEntry]) -> Bool {
    guard let data = try? FileCanvasStorage.encoder.encode(entries) else { return false }
    return write(data, to: indexURL)
  }

  @discardableResult public func writeDraft(_ draft: LocalIdeaMapDraft, id: String) -> Bool {
    guard let data = try? FileCanvasStorage.encoder.encode(draft) else { return false }
    return write(data, to: draftURL(id))
  }

  public func removeDraft(id: String) {
    try? fileManager.removeItem(at: draftURL(id))
  }
}

/// Volatile storage for tests and previews.
public final class InMemoryCanvasStorage: CanvasStoring {
  public var entries: [CanvasIndexEntry] = []
  public var drafts: [String: LocalIdeaMapDraft] = [:]
  public var failWrites = false
  public private(set) var lastError: String?

  public init() {}

  public func load() -> (entries: [CanvasIndexEntry], drafts: [String: LocalIdeaMapDraft], recoveryRaw: [String: String]) {
    (entries, drafts, [:])
  }

  public func writeIndex(_ entries: [CanvasIndexEntry]) -> Bool {
    if failWrites { lastError = FileCanvasStorage.storageErrorMessage; return false }
    self.entries = entries
    lastError = nil
    return true
  }

  public func writeDraft(_ draft: LocalIdeaMapDraft, id: String) -> Bool {
    if failWrites { lastError = FileCanvasStorage.storageErrorMessage; return false }
    drafts[id] = draft
    return true
  }

  public func removeDraft(id: String) { drafts[id] = nil }
}
