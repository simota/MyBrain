import Foundation

// Port of apps/web/src/domain/draftValidation.ts. The server re-validates every draft
// (models.rs `validate_draft`); validating locally first keeps invalid edits out of the save queue
// and lets the UI explain the limit instead of surfacing a generic 400.

public enum DraftLimits {
  public static let maxNodes = 200
  public static let maxConnections = 400
  public static let maxComments = 400
  public static let maxDraftJSONBytes = 8 * 1024 * 1024
  public static let label = 120
  public static let theme = 200
  public static let description = 1000
  public static let subitems = 10
  public static let markdownBytes = 20_000
  public static let commentBytes = 4000
  public static let icon = 40
  public static let idLength = 120
  public static let timestamp = 80
}

/// Character count as JavaScript `[...value].length` / Rust `chars().count()` (Unicode scalars).
@inline(__always) func scalarCount(_ value: String) -> Int { value.unicodeScalars.count }
@inline(__always) public func utf8Bytes(_ value: String) -> Int { value.utf8.count }

public func withinTextLimit(_ value: String, _ max: Int) -> Bool { scalarCount(value) <= max }

private func text(_ value: String, max: Int, min: Int = 0) -> Bool {
  scalarCount(value.trimmingCharacters(in: .whitespacesAndNewlines)) >= min && scalarCount(value) <= max
}

private func optionalText(_ value: String?, max: Int) -> Bool { value.map { text($0, max: max) } ?? true }
private func validId(_ value: String) -> Bool { text(value, max: DraftLimits.idLength, min: 1) }

private let jsonEncoder: JSONEncoder = {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.withoutEscapingSlashes]
  return encoder
}()

public func encodedSize<T: Encodable>(_ value: T) -> Int? {
  (try? jsonEncoder.encode(value))?.count
}

public func draftFitsRequest(_ draft: LocalIdeaMapDraft) -> Bool {
  guard let size = encodedSize(draft) else { return false }
  return size <= DraftLimits.maxDraftJSONBytes
}

private let rfc3339Pattern = try! NSRegularExpression(
  pattern: #"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$"#
)

func isRFC3339(_ value: String) -> Bool {
  let range = NSRange(value.startIndex..., in: value)
  return rfc3339Pattern.firstMatch(in: value, range: range) != nil
}

public enum DraftValidationError: Error, Equatable, Sendable {
  case metadata, shape, node(String), selectedNode, parentChain(String), connection(String), comment(String), size
}

/// Returns nil when the draft would be accepted by `isLocalIdeaMapDraft` and the server.
public func validateDraft(_ draft: LocalIdeaMapDraft) -> DraftValidationError? {
  guard draft.version == 1, text(draft.theme, max: DraftLimits.theme, min: 1) else { return .metadata }
  guard !draft.nodes.isEmpty, draft.nodes.count <= DraftLimits.maxNodes,
        draft.connections.count <= DraftLimits.maxConnections,
        draft.nodeComments.count <= DraftLimits.maxComments else { return .shape }

  var parents: [String: String?] = [:]
  for node in draft.nodes {
    guard validId(node.id), parents[node.id] == nil, text(node.label, max: DraftLimits.label, min: 1),
          optionalText(node.description, max: DraftLimits.description),
          optionalText(node.displayLabel, max: DraftLimits.label),
          optionalText(node.icon, max: DraftLimits.icon),
          node.parentId.map(validId) ?? true else { return .node(node.id) }
    if let subitems = node.subitems {
      guard subitems.count <= DraftLimits.subitems,
            subitems.allSatisfy({ text($0, max: DraftLimits.label, min: 1) }) else { return .node(node.id) }
    }
    if let markdown = node.markdownContent {
      guard utf8Bytes(markdown.body) <= DraftLimits.markdownBytes, text(markdown.updatedAt, max: DraftLimits.timestamp, min: 1) else {
        return .node(node.id)
      }
    }
    parents[node.id] = .some(node.parentId)
  }
  guard parents[draft.selectedNodeId] != nil else { return .selectedNode }
  for (nodeId, parent) in parents {
    var visited: Set<String> = [nodeId]
    var current = parent
    while let id = current {
      guard let next = parents[id], !visited.contains(id) else { return .parentChain(nodeId) }
      visited.insert(id)
      current = next
    }
  }
  var edgeIds = Set<String>()
  for edge in draft.connections {
    guard validId(edge.id), !edgeIds.contains(edge.id), edge.kind == "custom",
          parents[edge.sourceNodeId] != nil, parents[edge.targetNodeId] != nil else { return .connection(edge.id) }
    edgeIds.insert(edge.id)
  }
  var commentIds = Set<String>()
  for comment in draft.nodeComments {
    guard validId(comment.id), !commentIds.contains(comment.id), parents[comment.nodeId] != nil,
          text(comment.body, max: DraftLimits.commentBytes, min: 1), utf8Bytes(comment.body) <= DraftLimits.commentBytes,
          text(comment.commenterLabel, max: DraftLimits.label, min: 1), text(comment.createdAtLabel, max: DraftLimits.timestamp, min: 1),
          text(comment.scope, max: 120, min: 1) else { return .comment(comment.id) }
    if let createdAt = comment.createdAt, !isRFC3339(createdAt) { return .comment(comment.id) }
    commentIds.insert(comment.id)
  }
  guard draftFitsRequest(draft) else { return .size }
  return nil
}

public func isValidDraft(_ draft: LocalIdeaMapDraft) -> Bool { validateDraft(draft) == nil }
