import Foundation

// Port of apps/web/src/lib/mapSaveQueue.ts. One queue per canvas, owned by the library so leaving a
// canvas never cancels its outstanding save. Edits are debounced (700 ms), each attempt carries a
// persisted `request_id` so a retry after a lost response is replayed idempotently by the server,
// a 409 blocks the queue (local edits stay on device), and 400/413 drop that exact payload.

public struct SaveAttempt: Codable, Equatable, Sendable {
  public var draft: LocalIdeaMapDraft
  public var revision: Int?
  public var requestId: String
}

public typealias SaveOperation = @MainActor (_ draft: LocalIdeaMapDraft, _ revision: Int?, _ requestId: String) async -> Result<RemoteMapRef, APIFailure>

@MainActor
public final class MapSaveQueue {
  public static var debounceNanoseconds: UInt64 = 700_000_000

  private var pending: LocalIdeaMapDraft?
  private var confirmed: LocalIdeaMapDraft?
  private var rejected: LocalIdeaMapDraft?
  private var attempt: SaveAttempt?
  private var timer: Task<Void, Never>?
  private var running: Task<Void, Never>?
  private var stopped = false
  public private(set) var blocked = false
  public private(set) var revision: Int?

  private let save: SaveOperation
  private let onAttempt: (SaveAttempt?) -> Void
  private let onSaved: (LocalIdeaMapDraft, RemoteMapRef) -> Void
  private let onStatus: (SyncStatus) -> Void

  public init(revision: Int?, confirmed: LocalIdeaMapDraft?, attempt: SaveAttempt?, save: @escaping SaveOperation,
              onAttempt: @escaping (SaveAttempt?) -> Void, onSaved: @escaping (LocalIdeaMapDraft, RemoteMapRef) -> Void,
              onStatus: @escaping (SyncStatus) -> Void) {
    self.revision = revision
    self.confirmed = confirmed
    self.attempt = attempt
    self.save = save
    self.onAttempt = onAttempt
    self.onSaved = onSaved
    self.onStatus = onStatus
  }

  public var busy: Bool { running != nil }
  public var dirty: Bool { pending != nil || running != nil || attempt != nil }

  public func acknowledge(_ draft: LocalIdeaMapDraft, revision: Int?) {
    guard !dirty, !blocked else { return }
    confirmed = draft
    self.revision = revision
  }

  public func enqueue(_ draft: LocalIdeaMapDraft) {
    guard !stopped else { return }
    if rejected == draft { return }
    rejected = nil
    if !dirty && confirmed == draft { return }
    pending = draft
    guard !blocked else { return }
    onStatus(.syncing)
    timer?.cancel()
    timer = Task { [weak self] in
      try? await Task.sleep(nanoseconds: MapSaveQueue.debounceNanoseconds)
      guard !Task.isCancelled else { return }
      await self?.flush()
    }
  }

  /// Unblocks a conflicted queue after the user resolved it (reloaded or forked the canvas).
  public func resolveConflict(confirmed draft: LocalIdeaMapDraft, revision: Int?) {
    blocked = false
    pending = nil
    attempt = nil
    onAttempt(nil)
    confirmed = draft
    self.revision = revision
    onStatus(.synced)
  }

  public func flush() async {
    timer?.cancel()
    timer = nil
    if let running {
      await running.value
      // An edit enqueued after the running drain's last check would otherwise wait for the next retry.
      if self.running == nil, pending != nil, !blocked, !stopped { await flush() }
      return
    }
    guard !stopped, !blocked, pending != nil || attempt != nil else { return }
    let task = Task { [weak self] () -> Void in await self?.drain() }
    running = task
    await task.value
    running = nil
  }

  private func drain() async {
    while (pending != nil || attempt != nil) && !stopped && !blocked {
      if attempt == nil, let next = pending {
        attempt = SaveAttempt(draft: next, revision: revision, requestId: UUID().uuidString.lowercased())
        pending = nil
        onAttempt(attempt)
      }
      guard let current = attempt else { break }
      onStatus(.syncing)
      let result = await save(current.draft, current.revision, current.requestId)
      switch result {
      case .success(let remote):
        revision = remote.revision
        confirmed = current.draft
        onSaved(current.draft, remote)
        attempt = nil
        onAttempt(nil)
        if pending == current.draft { pending = nil }
        if pending == nil && !stopped { onStatus(.synced) }
      case .failure(let failure) where failure == .invalid || failure == .tooLarge:
        rejected = current.draft
        attempt = nil
        onAttempt(nil)
        onStatus(failure == .invalid ? .invalid : .tooLarge)
        if let pending, pending != current.draft { continue }
        pending = nil
        return
      case .failure(let failure):
        blocked = failure == .conflict
        onStatus(failure == .conflict ? .conflict : failure == .unauthorized ? .unauthorized : .failed)
        return
      }
    }
  }

  public func stop() async {
    stopped = true
    pending = nil
    timer?.cancel()
    if let running { await running.value }
  }
}
