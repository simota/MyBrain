import Foundation

// Ports of apps/web/src/domain/markdownContent.ts, nodeContent.ts and depth.ts.

private struct Rewrite {
  let regex: NSRegularExpression
  let template: String
  init(_ pattern: String, _ template: String = "") {
    regex = try! NSRegularExpression(pattern: pattern)
    self.template = template
  }
}

// Compiled once: `markdownPlainText` runs for every node on layout, export and canvas sizing.
private let plainTextRewrites: [Rewrite] = [
  Rewrite(#"^#{1,6}\s+"#), Rewrite(#"^>\s?"#), Rewrite(#"^[-*+]\s+\[[ xX]\]\s+"#), Rewrite(#"^[-*+]\s+"#),
  Rewrite(#"^\d+\.\s+"#), Rewrite(#"!\[([^\]]*)\]\([^)]+\)"#, "$1"), Rewrite(#"\[([^\]]+)\]\([^)]+\)"#, "$1"),
  Rewrite(#"[`*_~]"#),
]

/// Bodies change rarely but are re-measured on every canvas frame (card heights), so results are
/// memoized per body text. Bounded; cleared wholesale when full.
private final class PlainTextCache: @unchecked Sendable {
  private let lock = NSLock()
  private var values: [String: [String]] = [:]
  static let shared = PlainTextCache()
  static let capacity = 1024

  func value(_ body: String, compute: (String) -> [String]) -> [String] {
    lock.lock()
    if let cached = values[body] { lock.unlock(); return cached }
    lock.unlock()
    let result = compute(body)
    lock.lock()
    if values.count >= PlainTextCache.capacity { values.removeAll(keepingCapacity: true) }
    values[body] = result
    lock.unlock()
    return result
  }
}

/// `markdownPlainText`: strips block/inline Markdown syntax line by line, dropping blank lines.
public func markdownPlainText(_ body: String) -> [String] {
  if body.isEmpty { return [] }
  return PlainTextCache.shared.value(body, compute: computeMarkdownPlainText)
}

private func computeMarkdownPlainText(_ body: String) -> [String] {
  body.components(separatedBy: "\n").compactMap { rawLine in
    var line = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : rawLine
    for rewrite in plainTextRewrites {
      let mutable = NSMutableString(string: line)
      rewrite.regex.replaceMatches(in: mutable, range: NSRange(location: 0, length: mutable.length), withTemplate: rewrite.template)
      line = mutable as String
    }
    line = line.trimmingCharacters(in: .whitespaces)
    return line.isEmpty ? nil : line
  }
}

public struct NodeDisplayMarker: Equatable, Sendable {
  public enum Source: String, Sendable { case custom, structure, markdown, legacy, `default` }
  public var label: String
  public var icon: String
  public var source: Source
}

private let typeMarkers: [NodeType: (icon: String, label: String)] = [
  .root: ("◎", ""), .idea: ("•", ""), .customer: ("●", "顧客"), .problem: ("▲", "課題"),
  .solution: ("◆", "解決策"), .revenue: ("¥", "収益"), .competitor: ("⚑", "競合"),
  .risk: ("⚠", "リスク"), .mvp: ("▶", "MVP"), .learning: ("✎", "学び"),
]

private let typeTones: [NodeType: NodeTone] = [
  .root: .default, .idea: .default, .customer: .green, .problem: .danger, .solution: .purple,
  .revenue: .amber, .competitor: .blue, .risk: .danger, .mvp: .green, .learning: .amber,
]

public func typeLabel(_ type: NodeType) -> String { typeMarkers[type]?.label ?? "" }

public func effectiveTone(_ node: IdeaNode) -> NodeTone {
  if let tone = node.tone, tone != .default { return tone }
  return node.type.flatMap { typeTones[$0] } ?? .default
}

public func isRootNode(_ node: IdeaNode) -> Bool {
  node.type == .root || node.id == "root"
}

private let taskPattern = try! NSRegularExpression(pattern: #"^- \[[ xX]\]\s+"#, options: [.anchorsMatchLines])
private let tablePattern = try! NSRegularExpression(pattern: #"^\|.+\|\s*$"#, options: [.anchorsMatchLines])
private let imagePattern = try! NSRegularExpression(pattern: #"!\[[^\]]*\]\([^)]+\)"#)
private let headingPattern = try! NSRegularExpression(pattern: #"^#{1,4}\s+(.+)$"#, options: [.anchorsMatchLines])

private func matches(_ regex: NSRegularExpression, _ value: String) -> Bool {
  regex.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)) != nil
}

public func deriveNodeDisplayMarker(_ node: IdeaNode) -> NodeDisplayMarker {
  if let custom = node.displayLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !custom.isEmpty {
    return NodeDisplayMarker(label: custom, icon: node.type.flatMap { typeMarkers[$0]?.icon } ?? "•", source: .custom)
  }
  if isRootNode(node) { return NodeDisplayMarker(label: "", icon: "◎", source: .structure) }
  if let type = node.type, type != .idea, let marker = typeMarkers[type] {
    return NodeDisplayMarker(label: marker.label, icon: marker.icon, source: .legacy)
  }
  let body = node.markdownContent?.body ?? ""
  if matches(taskPattern, body) { return NodeDisplayMarker(label: "", icon: "☑", source: .markdown) }
  if matches(tablePattern, body) { return NodeDisplayMarker(label: "", icon: "▦", source: .markdown) }
  if matches(imagePattern, body) { return NodeDisplayMarker(label: "", icon: "▧", source: .markdown) }
  if matches(headingPattern, body) { return NodeDisplayMarker(label: "", icon: "◇", source: .markdown) }
  return NodeDisplayMarker(label: "", icon: "•", source: .default)
}

/// Depth along the parentId chain; missing parents and cycles resolve to 0 (cycle-safe, memoised).
public func computeNodeDepths(_ nodes: [IdeaNode]) -> [String: Int] {
  let byId = Dictionary(nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  var depths: [String: Int] = [:]

  func depthOf(_ id: String, _ seen: inout Set<String>) -> Int {
    if let cached = depths[id] { return cached }
    guard let node = byId[id], let parentId = node.parentId, byId[parentId] != nil, !seen.contains(id) else {
      depths[id] = 0
      return 0
    }
    seen.insert(id)
    let depth = depthOf(parentId, &seen) + 1
    depths[id] = depth
    return depth
  }

  for node in nodes {
    var seen = Set<String>()
    _ = depthOf(node.id, &seen)
  }
  return depths
}

/// Every node removed together with `nodeId` (the node and all of its descendants).
public func collectNodeAndDescendantIds(_ nodes: [IdeaNode], _ nodeId: String) -> Set<String> {
  var ids: Set<String> = [nodeId]
  var changed = true
  while changed {
    changed = false
    for node in nodes {
      if let parent = node.parentId, ids.contains(parent), !ids.contains(node.id) {
        ids.insert(node.id)
        changed = true
      }
    }
  }
  return ids
}
