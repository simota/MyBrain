import Foundation
import Observation

// Port of the document half of apps/web/src/state/useIdeaMap.ts: every editing operation, its
// validation message, and the undo/redo history (≤60 snapshots, selection restored on undo,
// selection-only changes never recorded, one entry per drag). UI-free so it is unit tested on Linux.

public struct MapSnapshot: Equatable, Sendable {
  public var nodes: [IdeaNode]
  public var connections: [MindMapConnection]
  public var nodeComments: [NodeComment]
  public var theme: String
  public var selectedNodeId: String
  public var selectedPromptActionId: PromptActionId

  func documentDiffers(from other: MapSnapshot) -> Bool {
    nodes != other.nodes || connections != other.connections || nodeComments != other.nodeComments || theme != other.theme
  }
}

public enum Direction: Sendable { case up, down, left, right }

@Observable
public final class IdeaMapEditor {
  public static let maxHistoryDepth = 60

  public private(set) var nodes: [IdeaNode]
  public private(set) var connections: [MindMapConnection]
  public private(set) var nodeComments: [NodeComment]
  public private(set) var theme: String
  public private(set) var hasStarted: Bool
  public private(set) var selectedNodeId: String
  public private(set) var selectedPromptActionId: PromptActionId
  public private(set) var editingError: String?
  /// A just-created node whose title should open straight into editing.
  public var pendingEditNodeId: String?
  public private(set) var canUndo = false
  public private(set) var canRedo = false

  /// Called with the full draft after every persisted change (document edits and selection).
  @ObservationIgnored public var onDraftChange: ((LocalIdeaMapDraft) -> Void)?
  @ObservationIgnored private var past: [MapSnapshot] = []
  @ObservationIgnored private var future: [MapSnapshot] = []
  @ObservationIgnored private var nodeSequence: Int
  @ObservationIgnored private var commentSequence: Int
  @ObservationIgnored private var preDragSnapshot: MapSnapshot?
  @ObservationIgnored private let now: () -> Date

  public init(draft: LocalIdeaMapDraft, now: @escaping () -> Date = Date.init) {
    let nodes = (draft.nodes.isEmpty ? [makeRootNode(theme: draft.theme)] : draft.nodes).map { node -> IdeaNode in
      var copy = node
      if copy.markdownContent == nil { copy.markdownContent = .empty }
      return copy
    }
    self.nodes = nodes
    self.connections = draft.connections
    self.nodeComments = draft.nodeComments
    self.theme = draft.theme
    self.hasStarted = draft.hasStarted
    self.selectedNodeId = nodes.contains { $0.id == draft.selectedNodeId } ? draft.selectedNodeId : nodes[0].id
    self.selectedPromptActionId = draft.selectedPromptActionId
    self.nodeSequence = IdeaMapEditor.maxSequence(nodes.map(\.id), prefix: "user-node-")
    self.commentSequence = IdeaMapEditor.maxSequence(draft.nodeComments.map(\.id), prefix: "local-comment-")
    self.now = now
  }

  // MARK: Derived state

  public var draft: LocalIdeaMapDraft {
    LocalIdeaMapDraft(
      hasStarted: hasStarted, theme: theme, nodes: nodes, connections: connections, nodeComments: nodeComments,
      selectedNodeId: selectedNode.id, selectedPromptActionId: selectedPromptActionId
    )
  }

  public var selectedNode: IdeaNode {
    nodes.first { $0.id == selectedNodeId } ?? nodes.first ?? makeRootNode(theme: theme)
  }

  public var selectedNodeComments: [NodeComment] { nodeComments.filter { $0.nodeId == selectedNode.id } }
  public var selectedNodeMcpQuestions: [NodeComment] { selectedNodeComments.filter(\.isMcp) }
  public var selectedNodeNotes: [NodeComment] { selectedNodeComments.filter(\.isLocalNote) }
  public var markdownExport: String { buildExportMarkdown(draft) }
  public func children(of nodeId: String) -> [IdeaNode] { nodes.filter { $0.parentId == nodeId } }
  public func node(_ id: String) -> IdeaNode? { nodes.first { $0.id == id } }

  public var primaryRootId: String? {
    nodes.first { $0.parentId == nil && isRootNode($0) }?.id ?? nodes.first { $0.parentId == nil }?.id
  }

  var snapshot: MapSnapshot {
    MapSnapshot(nodes: nodes, connections: connections, nodeComments: nodeComments, theme: theme,
                selectedNodeId: selectedNode.id, selectedPromptActionId: selectedPromptActionId)
  }

  // MARK: Commit / history

  private func commit(_ change: (inout MapSnapshot) -> Void) {
    let before = snapshot
    var after = before
    change(&after)
    guard after != before else { return }
    apply(after)
    if after.documentDiffers(from: before) && preDragSnapshot == nil { record(before) }
    emit()
  }

  private func record(_ previous: MapSnapshot) {
    past.append(previous)
    if past.count > IdeaMapEditor.maxHistoryDepth { past.removeFirst(past.count - IdeaMapEditor.maxHistoryDepth) }
    future.removeAll()
    refreshHistoryFlags()
  }

  private func apply(_ value: MapSnapshot) {
    nodes = value.nodes
    connections = value.connections
    nodeComments = value.nodeComments
    theme = value.theme
    selectedNodeId = value.selectedNodeId
    selectedPromptActionId = value.selectedPromptActionId
  }

  private func emit() {
    guard hasStarted, preDragSnapshot == nil else { return }
    onDraftChange?(draft)
  }

  private func refreshHistoryFlags() {
    canUndo = !past.isEmpty
    canRedo = !future.isEmpty
  }

  @discardableResult public func undo() -> Bool {
    guard let previous = past.popLast() else { return false }
    future.insert(snapshot, at: 0)
    apply(previous)
    refreshHistoryFlags()
    emit()
    return true
  }

  @discardableResult public func redo() -> Bool {
    guard !future.isEmpty else { return false }
    let next = future.removeFirst()
    past.append(snapshot)
    apply(next)
    refreshHistoryFlags()
    emit()
    return true
  }

  private func resetHistory() {
    past.removeAll()
    future.removeAll()
    refreshHistoryFlags()
  }

  // MARK: Validation helpers

  @discardableResult private func accept(_ valid: Bool, _ message: String) -> Bool {
    editingError = valid ? nil : message
    return valid
  }

  private func acceptText(_ value: String, _ max: Int, _ name: String) -> Bool {
    accept(withinTextLimit(value, max), "\(name)は\(max)文字以内で入力してください。")
  }

  private func acceptDraft(nodes nextNodes: [IdeaNode]? = nil, theme nextTheme: String? = nil,
                           connections nextConnections: [MindMapConnection]? = nil, comments: [NodeComment]? = nil) -> Bool {
    var candidate = draft
    if let nextNodes { candidate.nodes = nextNodes }
    if let nextTheme { candidate.theme = nextTheme }
    if let nextConnections { candidate.connections = nextConnections }
    if let comments { candidate.nodeComments = comments }
    return accept(draftFitsRequest(candidate), "キャンバス全体の保存上限（8 MiB）を超えています。本文を短くしてください。")
  }

  public func clearError() { editingError = nil }

  private static func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

  // MARK: Selection

  public func selectNode(_ nodeId: String) {
    guard nodeId != selectedNodeId, nodes.contains(where: { $0.id == nodeId }) else { return }
    commit { $0.selectedNodeId = nodeId }
  }

  public func selectPromptAction(_ id: PromptActionId) {
    commit { $0.selectedPromptActionId = id }
  }

  public func selectNextNode() {
    guard let index = nodes.firstIndex(where: { $0.id == selectedNode.id }) else { return }
    selectNode(nodes[(index + 1) % nodes.count].id)
  }

  public func selectPreviousNode() {
    guard let index = nodes.firstIndex(where: { $0.id == selectedNode.id }) else { return }
    selectNode(nodes[(index - 1 + nodes.count) % nodes.count].id)
  }

  public func selectInDirection(_ direction: Direction) {
    let current = selectedNode
    switch direction {
    case .up:
      if let parent = current.parentId { selectNode(parent) }
    case .down:
      if let child = nodes.first(where: { $0.parentId == current.id }) { selectNode(child.id) }
    case .left, .right:
      let siblings = nodes.filter { $0.parentId == current.parentId }
      guard let index = siblings.firstIndex(where: { $0.id == current.id }) else { return }
      let target = index + (direction == .left ? -1 : 1)
      if siblings.indices.contains(target) { selectNode(siblings[target].id) }
    }
  }

  // MARK: Theme

  /// Starts a new blank document for a theme (the "思考テーマ" prompt of a new canvas).
  @discardableResult public func startTheme(_ rawTheme: String) -> Bool {
    let value = IdeaMapEditor.trimmed(rawTheme)
    guard !value.isEmpty, acceptText(value, DraftLimits.label, "テーマ") else { return false }
    resetHistory()
    nodes = [makeRootNode(theme: value)]
    nodes[0].markdownContent = .empty
    connections = []
    nodeComments = []
    theme = value
    selectedNodeId = "root"
    hasStarted = true
    emit()
    return true
  }

  // MARK: Nodes

  private func reserveNode() -> Bool {
    accept(nodes.count < DraftLimits.maxNodes, "ノードは最大\(DraftLimits.maxNodes)個です。不要なノードを削除してから追加してください。")
  }

  private func nextNodeId() -> String {
    nodeSequence += 1
    return "user-node-\(nodeSequence)"
  }

  @discardableResult public func addChildNode(to parentId: String? = nil, label rawLabel: String) -> Bool {
    let label = IdeaMapEditor.trimmed(rawLabel)
    guard !label.isEmpty, acceptText(label, DraftLimits.label, "タイトル") else { return false }
    guard let parent = node(parentId ?? selectedNode.id), reserveNode() else { return false }
    let child = IdeaNode(id: nextNodeId(), label: label, type: .idea, markdownContent: .empty,
                         position: childSlotPosition(nodes, parent: parent), parentId: parent.id, createdBy: .user)
    guard acceptDraft(nodes: nodes + [child]) else { return false }
    commit {
      $0.nodes.append(child)
      $0.selectedNodeId = child.id
    }
    pendingEditNodeId = child.id
    return true
  }

  /// A standalone top-level idea at a canvas position (no parent link).
  @discardableResult public func addNode(label rawLabel: String, at position: NodePosition) -> Bool {
    let label = IdeaMapEditor.trimmed(rawLabel)
    guard !label.isEmpty, acceptText(label, DraftLimits.label, "タイトル"), position.isValid, reserveNode() else { return false }
    let node = IdeaNode(id: nextNodeId(), label: label, type: .idea, markdownContent: .empty, position: position, createdBy: .user)
    guard acceptDraft(nodes: nodes + [node]) else { return false }
    commit {
      $0.nodes.append(node)
      $0.selectedNodeId = node.id
    }
    pendingEditNodeId = node.id
    return true
  }

  private func update(_ nodeId: String, _ change: (inout IdeaNode) -> Void) -> [IdeaNode] {
    nodes.map { node in
      guard node.id == nodeId else { return node }
      var copy = node
      change(&copy)
      return copy
    }
  }

  @discardableResult public func editLabel(_ nodeId: String, _ rawLabel: String) -> Bool {
    let label = IdeaMapEditor.trimmed(rawLabel)
    guard !label.isEmpty, acceptText(label, DraftLimits.label, "タイトル"), node(nodeId) != nil else { return false }
    let next = update(nodeId) { $0.label = label }
    let isPrimary = nodeId == primaryRootId
    guard acceptDraft(nodes: next, theme: isPrimary ? label : theme) else { return false }
    commit {
      $0.nodes = next
      if isPrimary { $0.theme = label }
    }
    return true
  }

  @discardableResult public func editDisplayLabel(_ nodeId: String, _ raw: String) -> Bool {
    guard node(nodeId) != nil else { return false }
    let value = IdeaMapEditor.trimmed(raw)
    guard acceptText(value, DraftLimits.label, "ラベル") else { return false }
    let next = update(nodeId) { $0.displayLabel = value.isEmpty ? nil : value }
    guard acceptDraft(nodes: next) else { return false }
    commit { $0.nodes = next }
    return true
  }

  @discardableResult public func editDescription(_ nodeId: String, _ raw: String) -> Bool {
    guard node(nodeId) != nil else { return false }
    let value = IdeaMapEditor.trimmed(raw)
    guard acceptText(value, DraftLimits.description, "概要") else { return false }
    let next = update(nodeId) { $0.description = value.isEmpty ? nil : value }
    guard acceptDraft(nodes: next) else { return false }
    commit { $0.nodes = next }
    return true
  }

  @discardableResult public func editSubitems(_ nodeId: String, _ rawItems: [String]) -> Bool {
    guard let target = node(nodeId) else { return false }
    let items = rawItems.map(IdeaMapEditor.trimmed).filter { !$0.isEmpty }
    guard accept(items.count <= DraftLimits.subitems, "詳細項目は\(DraftLimits.subitems)項目以内で入力してください。") else { return false }
    guard items.allSatisfy({ acceptText($0, DraftLimits.label, "詳細項目") }) else { return false }
    if items == (target.subitems ?? []) { return true }
    let next = update(nodeId) { $0.subitems = items.isEmpty ? nil : items }
    guard acceptDraft(nodes: next) else { return false }
    commit { $0.nodes = next }
    return true
  }

  @discardableResult public func updateMarkdown(_ nodeId: String, _ body: String) -> Bool {
    guard let target = node(nodeId) else { return false }
    guard accept(utf8Bytes(body) <= DraftLimits.markdownBytes, "本文はUTF-8で20,000バイト以内にしてください。") else { return false }
    if target.markdownContent?.body == body { return true }
    let content = NodeMarkdownContent(body: body, updatedAt: iso8601Now(now()))
    let next = update(nodeId) { $0.markdownContent = content }
    guard acceptDraft(nodes: next) else { return false }
    commit { $0.nodes = next }
    return true
  }

  public func canDelete(_ nodeId: String) -> Bool {
    guard let target = node(nodeId) else { return false }
    return target.id != primaryRootId && !isRootNode(target)
  }

  @discardableResult public func deleteNode(_ nodeId: String) -> Bool {
    guard canDelete(nodeId), let target = node(nodeId) else { return false }
    let removed = collectNodeAndDescendantIds(nodes, nodeId)
    let remaining = nodes.filter { !removed.contains($0.id) }
    guard let first = remaining.first, !removed.contains(primaryRootId ?? "") else { return false }
    let nextSelected = remaining.first { $0.id == target.parentId }?.id ?? first.id
    commit {
      $0.nodes = remaining
      $0.connections.removeAll { removed.contains($0.sourceNodeId) || removed.contains($0.targetNodeId) }
      $0.nodeComments.removeAll { removed.contains($0.nodeId) }
      $0.selectedNodeId = nextSelected
    }
    return true
  }

  // MARK: Moving / layout

  public func beginMove(_ nodeId: String) {
    guard node(nodeId) != nil, preDragSnapshot == nil else { return }
    preDragSnapshot = snapshot
  }

  /// Intermediate drag frame: no history entry and no save.
  public func updateMove(_ nodeId: String, to position: NodePosition) {
    guard position.isValid, node(nodeId) != nil else { return }
    if preDragSnapshot == nil { preDragSnapshot = snapshot }
    nodes = update(nodeId) { $0.position = position }
  }

  /// Ends a drag: one history entry for the whole drag, and nothing at all for a tap-without-move.
  public func commitMove(_ nodeId: String, to position: NodePosition) {
    let before = preDragSnapshot ?? snapshot
    preDragSnapshot = nil
    guard position.isValid, before.nodes.contains(where: { $0.id == nodeId }) else {
      apply(before)
      return
    }
    if before.nodes.first(where: { $0.id == nodeId })?.position == position {
      apply(before)
      return
    }
    nodes = before.nodes.map { node in
      guard node.id == nodeId else { return node }
      var copy = node
      copy.position = position
      return copy
    }
    record(before)
    emit()
  }

  public func cancelMove() {
    guard let before = preDragSnapshot else { return }
    preDragSnapshot = nil
    apply(before)
  }

  @discardableResult public func autoLayout(options: AutoLayoutOptions = AutoLayoutOptions()) -> Bool {
    guard nodes.count >= 2 else { return false }
    let layout = computeAutoLayout(nodes, options: options)
    commit {
      $0.nodes = $0.nodes.map { node in
        guard let position = layout[node.id] else { return node }
        var copy = node
        copy.position = position
        return copy
      }
    }
    return true
  }

  // MARK: Connections

  @discardableResult public func addConnection(from sourceId: String, to targetId: String) -> Bool {
    guard sourceId != targetId else { return false }
    guard accept(connections.count < DraftLimits.maxConnections, "接続線は最大\(DraftLimits.maxConnections)本です。") else { return false }
    guard let source = node(sourceId), let target = node(targetId) else { return false }
    if target.parentId == source.id || source.parentId == target.id { return false }
    if connections.contains(where: { $0.sourceNodeId == sourceId && $0.targetNodeId == targetId }) { return false }
    let connection = MindMapConnection(id: "connection-\(UUID().uuidString.lowercased())", sourceNodeId: sourceId, targetNodeId: targetId)
    guard accept(draftFitsRequest({ var d = draft; d.connections.append(connection); return d }()),
                 "キャンバス全体の保存上限（8 MiB）を超えています。") else { return false }
    commit { $0.connections.append(connection) }
    return true
  }

  @discardableResult public func removeConnection(_ id: String) -> Bool {
    guard connections.contains(where: { $0.id == id }) else { return false }
    commit { $0.connections.removeAll { $0.id == id } }
    return true
  }

  // MARK: Notes (local_note comments)

  @discardableResult public func addNote(_ rawBody: String) -> Bool {
    let body = IdeaMapEditor.trimmed(rawBody)
    guard !body.isEmpty else { return false }
    guard accept(nodeComments.count < DraftLimits.maxComments && utf8Bytes(body) <= DraftLimits.commentBytes,
                 "コメントは最大400件、本文は4,000 UTF-8バイト以内です。") else { return false }
    commentSequence += 1
    let date = now()
    let created = iso8601Now(date)
    let comment = NodeComment(
      id: "local-comment-\(commentSequence)", nodeId: selectedNode.id, body: body, commenterLabel: "自分",
      createdAtLabel: String(created.prefix(16)).replacingOccurrences(of: "T", with: " "), createdAt: created, scope: "local_note"
    )
    guard acceptDraft(comments: [comment] + nodeComments) else { return false }
    commit { $0.nodeComments.insert(comment, at: 0) }
    return true
  }

  @discardableResult public func editNote(_ id: String, _ rawBody: String) -> Bool {
    let body = IdeaMapEditor.trimmed(rawBody)
    guard !body.isEmpty else { return false }
    guard accept(utf8Bytes(body) <= DraftLimits.commentBytes, "コメントは4,000 UTF-8バイト以内です。") else { return false }
    guard nodeComments.contains(where: { $0.id == id && $0.isLocalNote && $0.nodeId == selectedNode.id }) else { return false }
    commit {
      $0.nodeComments = $0.nodeComments.map { comment in
        guard comment.id == id else { return comment }
        var copy = comment
        copy.body = body
        return copy
      }
    }
    return true
  }

  @discardableResult public func deleteNote(_ id: String) -> Bool {
    guard nodeComments.contains(where: { $0.id == id && $0.isLocalNote && $0.nodeId == selectedNode.id }) else { return false }
    commit { $0.nodeComments.removeAll { $0.id == id } }
    return true
  }

  // MARK: Search

  /// Nodes whose label, display label, description, subitems or body contain the query.
  public func search(_ rawQuery: String) -> [IdeaNode] {
    let query = IdeaMapEditor.trimmed(rawQuery)
    guard !query.isEmpty else { return nodes }
    return nodes.filter { node in
      ([node.label, node.displayLabel ?? "", node.description ?? "", node.markdownContent?.body ?? ""] + (node.subitems ?? []))
        .contains { $0.localizedCaseInsensitiveContains(query) }
    }
  }

  static func maxSequence(_ ids: [String], prefix: String) -> Int {
    ids.reduce(0) { result, id in
      guard id.hasPrefix(prefix), let value = Int(id.dropFirst(prefix.count)) else { return result }
      return max(result, value)
    }
  }
}
