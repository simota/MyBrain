import Foundation
import Observation

// The iOS counterpart of apps/web/src/state/useCanvasLibrary.ts: the canvas list, the active canvas,
// on-device persistence, and DB sync. Local-first: every edit lands on disk immediately and is then
// pushed through a per-canvas MapSaveQueue (first save = idempotent `import-local-draft` keyed by
// the local canvas id, later saves = `PUT` with optimistic `expected_revision` + `request_id`).
// Remote changes (other surfaces, MCP agents) are pulled on `maps_changed` events, on foreground and
// on pull-to-refresh, and only ever replace canvases that have no unsynced local edits.

public enum CanvasImportError: Error, Equatable, Sendable {
  case parse(ExportParseError)
}

@MainActor
@Observable
public final class CanvasLibrary {
  public private(set) var entries: [CanvasIndexEntry] = []
  public private(set) var syncStatus: [String: SyncStatus] = [:]
  public private(set) var libraryStatus: SyncStatus = .idle
  public private(set) var activeCanvasId: String?
  public private(set) var activeDraft: LocalIdeaMapDraft?
  /// Bumped whenever the active canvas is replaced from outside the editor (remote update/reload).
  public private(set) var activeDraftVersion = 0
  /// A just-created canvas that has no theme yet; cancelling its theme prompt discards it.
  public private(set) var pendingCanvasId: String?
  public private(set) var lastMcpChange: MapChangeEvent?
  public private(set) var storageError: String?
  public private(set) var recoveryRaw: [String: String] = [:]

  @ObservationIgnored private var drafts: [String: LocalIdeaMapDraft] = [:]
  @ObservationIgnored private var queues: [String: MapSaveQueue] = [:]
  @ObservationIgnored private var deletionInFlight = Set<String>()
  @ObservationIgnored private var refreshInFlight = false
  @ObservationIgnored private var navigation = 0
  @ObservationIgnored private let storage: CanvasStoring
  @ObservationIgnored private var clientProvider: () -> MyBrainAPIClient?
  @ObservationIgnored private let now: () -> Date

  public init(storage: CanvasStoring, client: @escaping () -> MyBrainAPIClient?, now: @escaping () -> Date = Date.init) {
    self.storage = storage
    self.clientProvider = client
    self.now = now
    let loaded = storage.load()
    entries = loaded.entries
    drafts = loaded.drafts
    recoveryRaw = loaded.recoveryRaw
  }

  private var client: MyBrainAPIClient? { clientProvider() }
  public var isConfigured: Bool { client != nil }

  // MARK: Derived

  public var canvases: [CanvasIndexEntry] {
    entries.filter { !$0.deleted }.sorted { $0.updatedAt > $1.updatedAt }
  }

  public var activeEntry: CanvasIndexEntry? { entries.first { $0.id == activeCanvasId } }
  public var activeIsPending: Bool { activeCanvasId != nil && activeCanvasId == pendingCanvasId }
  public var hasPendingWork: Bool { entries.contains { $0.deleted || ($0.dirty && !$0.recovery && (drafts[$0.id]?.hasStarted ?? false)) } }

  public func status(for id: String) -> SyncStatus {
    if let status = syncStatus[id] { return status }
    guard let entry = entries.first(where: { $0.id == id }) else { return .idle }
    if client == nil { return .unconfigured }
    return entry.remoteMapId != nil && !entry.dirty ? .synced : .idle
  }

  public func draft(for id: String) -> LocalIdeaMapDraft? { drafts[id] }

  // MARK: Persistence helpers

  private func updateEntries(_ change: (inout [CanvasIndexEntry]) -> Void) {
    change(&entries)
    storage.writeIndex(entries)
    storageError = storage.lastError
  }

  private func updateEntry(_ id: String, _ change: (inout CanvasIndexEntry) -> Void) {
    updateEntries { items in
      if let index = items.firstIndex(where: { $0.id == id }) { change(&items[index]) }
    }
  }

  private func setDraft(_ draft: LocalIdeaMapDraft, for id: String) {
    drafts[id] = draft
    storage.writeDraft(draft, id: id)
    storageError = storage.lastError
  }

  private func setActive(_ id: String?, _ draft: LocalIdeaMapDraft?) {
    activeCanvasId = id
    activeDraft = draft
  }

  // MARK: Configuration

  /// Call after the server URL or token changed: drops queues bound to the old client and retries.
  public func reconfigure(client: @escaping () -> MyBrainAPIClient?) async {
    for queue in queues.values { await queue.stop() }
    queues.removeAll()
    syncStatus.removeAll()
    libraryStatus = .idle
    clientProvider = client
    await retryPending()
  }

  // MARK: Save queues

  private func queue(for id: String) -> MapSaveQueue? {
    guard client != nil else { return nil }
    if let existing = queues[id] { return existing }
    guard let entry = entries.first(where: { $0.id == id }), !entry.deleted, !entry.recovery else { return nil }
    let queue = MapSaveQueue(
      revision: entry.remoteRevision,
      confirmed: entry.dirty ? nil : drafts[id],
      attempt: entry.saveAttempt,
      save: { [weak self] draft, revision, requestId in
        guard let self else { return .failure(.unavailable) }
        return await self.performSave(id: id, draft: draft, revision: revision, requestId: requestId)
      },
      onAttempt: { [weak self] attempt in self?.updateEntry(id) { $0.saveAttempt = attempt } },
      onSaved: { [weak self] saved, remote in
        guard let self else { return }
        self.updateEntry(id) {
          $0.remoteMapId = remote.mapId
          $0.remoteRevision = remote.revision
          $0.importDraft = nil
          $0.saveAttempt = nil
          $0.syncedAt = self.now()
          $0.dirty = self.drafts[id] != saved
        }
      },
      onStatus: { [weak self] status in self?.syncStatus[id] = status }
    )
    queues[id] = queue
    return queue
  }

  private func performSave(id: String, draft: LocalIdeaMapDraft, revision: Int?, requestId: String) async -> Result<RemoteMapRef, APIFailure> {
    guard let client, let latest = entries.first(where: { $0.id == id }), !latest.deleted else { return .failure(.unavailable) }
    if let mapId = latest.remoteMapId {
      return await client.saveMap(mapId, draft: draft, expectedRevision: revision ?? 1, requestId: requestId)
    }
    // Idempotent imports acknowledge the first payload, even when their first response was lost.
    let importDraft = latest.importDraft ?? draft
    updateEntry(id) { $0.importDraft = importDraft }
    let imported = await client.importLocalDraft(importDraft, importId: id)
    switch imported {
    case .failure(let failure):
      if failure == .invalid || failure == .tooLarge { updateEntry(id) { $0.importDraft = nil } }
      return imported
    case .success(let remote):
      updateEntry(id) {
        $0.remoteMapId = remote.mapId
        $0.remoteRevision = 1
      }
      if entries.first(where: { $0.id == id })?.deleted == true { return imported }
      if importDraft != draft || (remote.revision != nil && remote.revision != 1) {
        return await client.saveMap(remote.mapId, draft: draft, expectedRevision: 1, requestId: requestId)
      }
      return imported
    }
  }

  // MARK: Editing entry points

  /// Records a draft the active editor emitted (or any programmatic change) and queues its sync.
  public func storeDraft(_ draft: LocalIdeaMapDraft, for id: String) {
    guard let entry = entries.first(where: { $0.id == id }), !entry.deleted else { return }
    let changed = drafts[id] != draft
    setDraft(draft, for: id)
    let title = draft.theme.trimmingCharacters(in: .whitespacesAndNewlines)
    updateEntry(id) {
      $0.title = title.isEmpty ? untitledCanvasTitle : title
      $0.nodeCount = draft.nodes.count
      if changed { $0.updatedAt = self.now() }
      $0.dirty = changed || $0.dirty
    }
    if activeCanvasId == id { activeDraft = draft }
    if draft.hasStarted && pendingCanvasId == id { pendingCanvasId = nil }
    if draft.hasStarted && (changed || entry.dirty || entry.remoteMapId == nil) { queue(for: id)?.enqueue(draft) }
  }

  @discardableResult public func createCanvas() -> String {
    addCanvas(blankDraft(), pending: true)
  }

  @discardableResult private func addCanvas(_ draft: LocalIdeaMapDraft, pending: Bool) -> String {
    if let active = activeCanvasId, let queue = queues[active] { Task { await queue.flush() } }
    navigation += 1
    let id = UUID().uuidString.lowercased()
    let title = draft.theme.trimmingCharacters(in: .whitespacesAndNewlines)
    setDraft(draft, for: id)
    updateEntries {
      $0.insert(CanvasIndexEntry(id: id, title: title.isEmpty ? untitledCanvasTitle : title, nodeCount: draft.nodes.count,
                                 createdAt: now(), updatedAt: now()), at: 0)
    }
    setActive(id, draft)
    pendingCanvasId = pending ? id : nil
    if draft.hasStarted { queue(for: id)?.enqueue(draft) }
    return id
  }

  public func openCanvas(_ id: String) async {
    navigation += 1
    let request = navigation
    if let active = activeCanvasId, let queue = queues[active] { Task { await queue.flush() } }
    guard let entry = entries.first(where: { $0.id == id && !$0.deleted }), !entry.recovery else { return }
    var draft = drafts[id]
    if draft == nil, let mapId = entry.remoteMapId, let client {
      if case .success(let loaded) = await client.getMap(mapId) {
        draft = loaded.draft
        setDraft(loaded.draft, for: id)
        updateEntry(id) { $0.remoteRevision = loaded.remote.revision ?? $0.remoteRevision; $0.dirty = false }
      }
    }
    guard let draft, request == navigation, entries.first(where: { $0.id == id })?.deleted == false else { return }
    setActive(id, draft)
    pendingCanvasId = nil
  }

  public func goHome() {
    navigation += 1
    let id = activeCanvasId
    setActive(nil, nil)
    if let id, pendingCanvasId == id {
      discardPending(id)
    } else if let id, let queue = queues[id] {
      Task { await queue.flush() }
    }
    Task { await refreshRemoteMaps() }
  }

  /// A canvas whose theme was never entered has never been sent anywhere, so it is simply dropped.
  private func discardPending(_ id: String) {
    pendingCanvasId = nil
    drafts[id] = nil
    storage.removeDraft(id: id)
    updateEntries { $0.removeAll { $0.id == id } }
  }

  public func renameCanvas(_ id: String, to rawTitle: String) async {
    let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, withinTextLimit(title, DraftLimits.label), var draft = drafts[id] else { return }
    let rootId = draft.nodes.first { $0.parentId == nil && isRootNode($0) }?.id ?? draft.nodes.first { $0.parentId == nil }?.id
    draft.theme = title
    draft.nodes = draft.nodes.map { node in
      guard node.id == rootId else { return node }
      var copy = node
      copy.label = title
      return copy
    }
    guard isValidDraft(draft) else { return }
    storeDraft(draft, for: id)
    if activeCanvasId == id { activeDraftVersion += 1 }
    await syncCanvas(id)
  }

  public func deleteCanvas(_ id: String) async {
    if pendingCanvasId == id {
      if activeCanvasId == id { setActive(nil, nil) }
      discardPending(id)
      return
    }
    updateEntry(id) { $0.deleted = true }
    if activeCanvasId == id { setActive(nil, nil) }
    if let queue = queues[id] { await queue.stop() }
    await finishDeletion(id)
  }

  private func finishDeletion(_ id: String) async {
    guard let entry = entries.first(where: { $0.id == id }), entry.deleted, !deletionInFlight.contains(id) else { return }
    var remoteMapId = entry.remoteMapId
    if remoteMapId == nil && entry.importDraft == nil && entry.saveAttempt == nil {
      // Never sent to the server: nothing to delete remotely.
      removeEntry(id)
      return
    }
    guard let client else { return }
    deletionInFlight.insert(id)
    defer { deletionInFlight.remove(id) }
    if remoteMapId == nil {
      // An import may have reached the server with its response lost: resolve it by import id.
      let draft = entry.importDraft ?? entry.saveAttempt?.draft ?? drafts[id] ?? blankDraft(title: entry.title)
      guard case .success(let remote) = await client.importLocalDraft(draft, importId: id) else { return }
      remoteMapId = remote.mapId
      updateEntry(id) { $0.remoteMapId = remote.mapId }
    }
    guard let mapId = remoteMapId, case .success = await client.deleteMap(mapId) else { return }
    removeEntry(id)
  }

  private func removeEntry(_ id: String) {
    drafts[id] = nil
    queues[id] = nil
    syncStatus[id] = nil
    recoveryRaw[id] = nil
    storage.removeDraft(id: id)
    updateEntries { $0.removeAll { $0.id == id } }
  }

  // MARK: Import / conflict resolution

  @discardableResult public func importCanvas(from data: Data) -> Result<String, ExportParseError> {
    switch parseIdeaMapImport(data) {
    case .failure(let error): return .failure(error)
    case .success(var draft):
      draft.hasStarted = true
      addCanvas(draft, pending: false)
      return .success(draft.theme)
    }
  }

  /// Keeps the conflicting local edits as a new canvas, then reloads the original from the server.
  public func forkConflictedCanvas(_ id: String) async -> String? {
    guard var draft = drafts[id] else { return nil }
    draft.hasStarted = true
    let suffix = "（この端末の版）"
    if withinTextLimit(draft.theme + suffix, DraftLimits.label) {
      let oldTheme = draft.theme
      draft.theme += suffix
      if let rootIndex = draft.nodes.firstIndex(where: { $0.parentId == nil && isRootNode($0) && $0.label == oldTheme }) {
        draft.nodes[rootIndex].label = draft.theme
      }
    }
    let newId = addCanvas(draft, pending: false)
    await reloadFromServer(id, activate: false)
    return newId
  }

  /// Discards local edits and replaces the canvas with the server's latest version.
  public func reloadFromServer(_ id: String, activate: Bool = true) async {
    guard let client, let mapId = entries.first(where: { $0.id == id })?.remoteMapId,
          case .success(let loaded) = await client.getMap(mapId) else { return }
    setDraft(loaded.draft, for: id)
    let revision = loaded.remote.revision
    updateEntry(id) {
      $0.remoteRevision = revision
      $0.dirty = false
      $0.saveAttempt = nil
      $0.importDraft = nil
      $0.title = loaded.draft.theme
      $0.nodeCount = loaded.draft.nodes.count
      $0.syncedAt = now()
    }
    if let queue = queues[id] { queue.resolveConflict(confirmed: loaded.draft, revision: revision) } else { syncStatus[id] = .synced }
    if activeCanvasId == id || (activate && activeCanvasId == nil) {
      setActive(id, loaded.draft)
      activeDraftVersion += 1
    }
  }

  // MARK: Sync

  public func syncCanvas(_ id: String) async {
    guard let entry = entries.first(where: { $0.id == id }) else { return }
    if entry.deleted { await finishDeletion(id); return }
    guard let draft = drafts[id], draft.hasStarted, entry.dirty || entry.remoteMapId == nil || entry.saveAttempt != nil else { return }
    guard let queue = queue(for: id) else { return }
    queue.enqueue(draft)
    await queue.flush()
  }

  /// Pushes every pending save now (used when the app moves to the background).
  public func flushAll() async {
    for queue in queues.values { await queue.flush() }
  }

  public func syncActiveCanvas() async {
    if let id = activeCanvasId { await syncCanvas(id) }
  }

  public func retryPending() async {
    for entry in entries { await syncCanvas(entry.id) }
    await refreshRemoteMaps()
  }

  public func handle(_ event: MapChangeEvent) async {
    if event.isMcp { lastMcpChange = event }
    await refreshRemoteMaps()
  }

  /// Pulls the server's map list: adds maps created elsewhere, replaces clean canvases whose remote
  /// revision advanced, and drops clean canvases deleted elsewhere. Unsynced local edits always win.
  public func refreshRemoteMaps() async {
    guard let client, !refreshInFlight else {
      if client == nil { libraryStatus = .unconfigured }
      return
    }
    // A create event can arrive before its import response gives us the remote id.
    if entries.contains(where: { $0.remoteMapId == nil && (queues[$0.id]?.busy ?? false) }) { return }
    refreshInFlight = true
    defer { refreshInFlight = false }
    let requested = Dictionary(entries.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let listed: [RemoteMapSummary]
    switch await client.listMaps() {
    case .success(let maps): listed = maps
    case .failure(let failure):
      libraryStatus = failure == .unauthorized ? .unauthorized : .failed
      return
    }
    libraryStatus = .synced

    func entryFor(_ summary: RemoteMapSummary) -> CanvasIndexEntry? {
      entries.first { $0.remoteMapId == summary.id || $0.id == summary.importId }
    }
    let changed = listed.filter { summary in
      guard let entry = entryFor(summary) else { return true }
      return !entry.deleted && !entry.recovery && !entry.dirty && !(queues[entry.id]?.dirty ?? false)
        && (drafts[entry.id] == nil || entry.remoteRevision == nil || summary.revision > (entry.remoteRevision ?? 0))
    }
    for summary in changed {
      guard case .success(let loaded) = await client.getMap(summary.id) else { continue }
      let entry = entryFor(summary)
      if entry?.deleted == true { continue }
      if entry == nil && entries.contains(where: { $0.remoteMapId == nil && ((queues[$0.id]?.busy ?? false) || deletionInFlight.contains($0.id)) }) { continue }
      let id = entry?.id ?? summary.id
      if entry?.dirty == true || (queues[id]?.dirty ?? false) { continue }
      let revision = loaded.remote.revision ?? summary.revision
      if let known = entry?.remoteRevision, revision <= known, drafts[id] != nil { continue }
      setDraft(loaded.draft, for: id)
      queues[id]?.acknowledge(loaded.draft, revision: revision)
      let updatedAt = ISO8601DateFormatter.flexibleDate(loaded.updatedAt ?? summary.updatedAt) ?? now()
      updateEntries { items in
        var next = entry ?? CanvasIndexEntry(id: id, title: summary.title, nodeCount: 0, createdAt: updatedAt, updatedAt: updatedAt)
        next.title = loaded.draft.theme
        next.nodeCount = loaded.draft.nodes.count
        next.remoteMapId = summary.id
        next.remoteRevision = revision
        next.dirty = false
        next.updatedAt = updatedAt
        next.syncedAt = now()
        if let index = items.firstIndex(where: { $0.id == id }) { items[index] = next } else { items.append(next) }
      }
      if activeCanvasId == id {
        activeDraft = loaded.draft
        activeDraftVersion += 1
      }
    }
    let remoteIds = Set(listed.map(\.id))
    let removed = entries.filter { entry in
      !(entry.deleted || entry.remoteMapId == nil || remoteIds.contains(entry.remoteMapId!) || entry.dirty
        || (queues[entry.id]?.dirty ?? false) || requested[entry.id] != entry)
    }
    for entry in removed { removeEntry(entry.id) }
    if let active = activeCanvasId, !entries.contains(where: { $0.id == active }) { setActive(nil, nil) }
  }

  // MARK: Recovery

  /// Raw data of canvases that could not be read, for the user to save as JSON.
  public var recoveries: [(id: String, title: String, raw: String)] {
    entries.filter(\.recovery).map { ($0.id, $0.title, recoveryRaw[$0.id] ?? "") }
  }

  public func discardRecovery(_ id: String) { removeEntry(id) }
}

extension ISO8601DateFormatter {
  static func flexibleDate(_ value: String) -> Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = fractional.date(from: value) { return date }
    return ISO8601DateFormatter().date(from: value)
  }
}
