import Foundation

// Ports of apps/web/src/domain/hypothesis.ts and the Markdown / JSON parts of exportContent.ts.
// As on the web, the hypothesis snapshot is derived only for the Markdown export and is never shown
// in the Thinking Panel.

public enum Confidence: String, Sendable { case unknown, low, medium, high }

public struct HypothesisSnapshot: Equatable, Sendable {
  public var who: String
  public var problem: String
  public var solution: String
  public var validation: String
  public var confidence: Confidence
  public var openQuestions: [String]
}

private func pickByKeyword(_ values: [String], _ keywords: [String]) -> [String] {
  values.filter { value in keywords.contains { value.contains($0) } }
}

private let semanticPrefix = try! NSRegularExpression(pattern: #"^(顧客|課題|解決策|収益実験案|MVP):\s*"#)

private func stripSemanticPrefix(_ value: String) -> String {
  let mutable = NSMutableString(string: value)
  semanticPrefix.replaceMatches(in: mutable, range: NSRange(location: 0, length: mutable.length), withTemplate: "")
  return (mutable as String).trimmingCharacters(in: .whitespaces)
}

private func unique(_ values: [String]) -> [String] {
  var seen = Set<String>()
  return values.filter { !$0.isEmpty && seen.insert($0).inserted }
}

public func buildHypothesis(selectedNode: IdeaNode, nodes: [IdeaNode]) -> HypothesisSnapshot {
  let markdownTexts = nodes.flatMap { markdownPlainText($0.markdownContent?.body ?? "") }
  func labels(of type: NodeType) -> [String] {
    nodes.filter { $0.type == type }.flatMap { $0.subitems ?? [$0.label] }
  }
  let validationTexts = pickByKeyword(markdownTexts, ["検証", "MVP", "確認", "ヒアリング"])
  let allLabels = nodes.map(\.label)
  let customers = unique(pickByKeyword(markdownTexts, ["顧客", "利用者", "対象"]).map(stripSemanticPrefix) + labels(of: .customer))
  let problems = unique(pickByKeyword(markdownTexts, ["課題", "困", "損失"]).map(stripSemanticPrefix) + labels(of: .problem))
  let solutions = unique(pickByKeyword(markdownTexts, ["解決", "提供", "機能"]).map(stripSemanticPrefix) + labels(of: .solution))
  let risks = unique(validationTexts.map(stripSemanticPrefix)
    + pickByKeyword(markdownTexts, ["競合", "代替", "障壁", "リスク"]).map(stripSemanticPrefix) + labels(of: .risk))
  let mvps = unique(validationTexts.map(stripSemanticPrefix) + labels(of: .mvp))
  let competitors = unique(pickByKeyword(markdownTexts, ["競合", "代替", "比較"]).map(stripSemanticPrefix) + labels(of: .competitor))

  let who = customers.prefix(3).joined(separator: "や")
  let problem = problems.prefix(3).joined(separator: "、")
  let solution = solutions.prefix(3).joined(separator: "、")
  return HypothesisSnapshot(
    who: who.isEmpty ? "50〜300名規模の企業" : who,
    problem: !problem.isEmpty ? problem : (markdownTexts.first ?? "\(selectedNode.label)の切実な課題がまだ粗い状態です"),
    solution: "\(!solution.isEmpty ? solution : (allLabels.first { $0 != selectedNode.label } ?? selectedNode.label))を組み合わせる",
    validation: mvps.first ?? "5社にヒアリングし、問い合わせ件数・既存運用・支払い意欲を確認する",
    confidence: !risks.isEmpty || !competitors.isEmpty ? .medium : .low,
    openQuestions: [
      "現場で最も時間を奪っている質問は何ですか？",
      competitors.first.map { "\($0)で十分だと判断される条件は何ですか？" } ?? "既存のFAQ運用での失敗経験はありますか？",
      risks.first.map { "\($0)を最初にどう実験しますか？" } ?? "導入の決め手になりそうな成果指標は何ですか？",
    ]
  )
}

// MARK: - Markdown export

public func buildExportMarkdown(_ draft: LocalIdeaMapDraft) -> String {
  let selectedNode = draft.nodes.first { $0.id == draft.selectedNodeId } ?? draft.nodes.first
  let hypothesis = selectedNode.map { buildHypothesis(selectedNode: $0, nodes: draft.nodes) }
  let selectedMarkdown = selectedNode?.markdownContent?.body.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

  var lines: [String] = [
    "# \(draft.theme)",
    "",
    "## 概要",
    "- ノード数: \(draft.nodes.count)",
    "- 選択ノード: \(selectedNode?.label ?? "なし")",
    "",
    "## 仮説",
    hypothesis.map { "\($0.who)では、\($0.problem)。\($0.solution)ことで価値を作れるのではないか。" } ?? "仮説はまだありません。",
    "",
    "## マップ",
  ]
  lines += markdownMapSection(draft.nodes, draft.connections)
  if !selectedMarkdown.isEmpty { lines += ["", "## 選択ノード本文", selectedMarkdown] }
  lines += ["", "## 未実験の問い"]
  lines += hypothesis.map { $0.openQuestions.map { "- \($0)" } } ?? ["- まだありません。"]
  lines += ["", "## 次の実験アクション", "- \(hypothesis?.validation ?? "次の実験アクションはまだありません。")"]
  return lines.joined(separator: "\n")
}

private func markdownMapSection(_ nodes: [IdeaNode], _ connections: [MindMapConnection]) -> [String] {
  if nodes.isEmpty { return ["- ノードはまだありません。"] }
  let byId = Dictionary(nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  var children: [String: [IdeaNode]] = [:]
  for node in nodes {
    guard let parent = node.parentId, byId[parent] != nil else { continue }
    children[parent, default: []].append(node)
  }
  var visited = Set<String>()
  func treeLines(_ node: IdeaNode, _ depth: Int) -> [String] {
    guard visited.insert(node.id).inserted else { return [] }
    let indent = String(repeating: "  ", count: depth)
    let marker = deriveNodeDisplayMarker(node)
    var line = "\(indent)- \(node.label)"
    if !marker.label.isEmpty { line += " [\(marker.label)]" }
    if let description = node.description, !description.isEmpty { line += ": \(description)" }
    let sub = (node.subitems ?? []).map { "\(String(repeating: "  ", count: depth + 1))- \($0)" }
    return [line] + sub + (children[node.id] ?? []).flatMap { treeLines($0, depth + 1) }
  }
  let roots = nodes.filter { $0.parentId == nil || byId[$0.parentId!] == nil }
  let tree = roots.flatMap { treeLines($0, 0) }
  let missing = nodes.filter { !visited.contains($0.id) }.flatMap { treeLines($0, 0) }

  var seen = Set<String>()
  let rows: [String] = connections.compactMap { connection in
    guard let source = byId[connection.sourceNodeId], let target = byId[connection.targetNodeId], source.id != target.id else { return nil }
    guard seen.insert("\(source.id)->\(target.id)").inserted else { return nil }
    return "| \(tableCell("\(source.label) (\(source.id))")) | \(tableCell("\(target.label) (\(target.id))")) | custom |"
  }
  let links = rows.isEmpty ? ["- 追加の関連リンクはありません。"] : ["| From | To | 種別 |", "| --- | --- | --- |"] + rows
  return ["### 親子ツリー"] + tree + missing + ["", "### 関連線"] + links
}

private let whitespaceRun = try! NSRegularExpression(pattern: #"\s+"#)

private func tableCell(_ value: String) -> String {
  let mutable = NSMutableString(string: value.replacingOccurrences(of: "|", with: "\\|"))
  whitespaceRun.replaceMatches(in: mutable, range: NSRange(location: 0, length: mutable.length), withTemplate: " ")
  return (mutable as String).trimmingCharacters(in: .whitespaces)
}

// MARK: - JSON export (`ideamap.export.v1`)

public let ideaMapExportSchemaVersion = "ideamap.export.v1"

public struct IdeaMapExportV1: Codable, Equatable, Sendable {
  public struct App: Codable, Equatable, Sendable {
    public var name: String
    public var packageVersion: String?
  }
  public struct Canvas: Codable, Equatable, Sendable {
    public var title: String
    public var document: LocalIdeaMapDraft
  }
  public var schemaVersion: String
  public var exportedAt: String
  public var app: App
  public var canvas: Canvas
}

public func iso8601Now(_ date: Date = Date()) -> String {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return formatter.string(from: date)
}

public func buildIdeaMapExport(_ draft: LocalIdeaMapDraft, exportedAt: String = iso8601Now()) -> IdeaMapExportV1 {
  let title = draft.theme.trimmingCharacters(in: .whitespacesAndNewlines)
  return IdeaMapExportV1(
    schemaVersion: ideaMapExportSchemaVersion, exportedAt: exportedAt, app: .init(name: "MyBrain", packageVersion: nil),
    canvas: .init(title: title.isEmpty ? untitledCanvasTitle : title, document: draft)
  )
}

public func encodeIdeaMapExport(_ draft: LocalIdeaMapDraft, exportedAt: String = iso8601Now()) throws -> Data {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
  return try encoder.encode(buildIdeaMapExport(draft, exportedAt: exportedAt))
}

public enum ExportParseError: Error, Equatable, Sendable {
  case notJSON, unsupportedSchema, invalidDocument

  public var message: String {
    switch self {
    case .notJSON: return "JSONの形式を確認してください。"
    case .unsupportedSchema: return "対応していない出力形式です（ideamap.export.v1 のみ取り込めます）。"
    case .invalidDocument: return "キャンバスの内容が不正です。上限や必須項目を確認してください。"
    }
  }
}

/// Parses `ideamap.export.v1` (the file the web/desktop "出力 → JSON" writes) or a bare draft.
public func parseIdeaMapImport(_ data: Data) -> Result<LocalIdeaMapDraft, ExportParseError> {
  guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return .failure(.notJSON) }
  let decoder = JSONDecoder()
  if object["schemaVersion"] == nil, object["nodes"] != nil {
    guard let draft = try? decoder.decode(LocalIdeaMapDraft.self, from: data), isValidDraft(draft),
          hasOnlyKnownKeys(object) else { return .failure(.invalidDocument) }
    return .success(draft)
  }
  guard object["schemaVersion"] as? String == ideaMapExportSchemaVersion else { return .failure(.unsupportedSchema) }
  guard let canvas = object["canvas"] as? [String: Any], canvas["title"] is String,
        let document = canvas["document"] as? [String: Any], hasOnlyKnownKeys(document),
        let parsed = try? decoder.decode(IdeaMapExportV1.self, from: data), isValidDraft(parsed.canvas.document) else {
    return .failure(.invalidDocument)
  }
  return .success(parsed.canvas.document)
}

/// The server and the web reject unknown keys (`deny_unknown_fields` / `keysOnly`); Codable ignores
/// them, so the import path checks them explicitly to avoid creating a canvas that can never sync.
private func hasOnlyKnownKeys(_ draft: [String: Any]) -> Bool {
  let draftKeys: Set<String> = ["version", "hasStarted", "theme", "nodes", "connections", "nodeComments", "selectedNodeId", "selectedPromptActionId"]
  let nodeKeys: Set<String> = ["id", "label", "displayLabel", "type", "description", "position", "parentId", "createdBy", "tone", "icon", "subitems", "markdownContent"]
  let positionKeys: Set<String> = ["left", "right", "top", "bottom"]
  let markdownKeys: Set<String> = ["body", "updatedAt"]
  let edgeKeys: Set<String> = ["id", "sourceNodeId", "targetNodeId", "kind"]
  let commentKeys: Set<String> = ["id", "nodeId", "body", "commenterLabel", "createdAtLabel", "createdAt", "scope", "createdBy"]
  func only(_ value: Any?, _ keys: Set<String>) -> Bool {
    guard let dict = value as? [String: Any] else { return value == nil }
    return Set(dict.keys).isSubset(of: keys)
  }
  guard only(draft, draftKeys) else { return false }
  for node in draft["nodes"] as? [Any] ?? [] {
    guard only(node, nodeKeys), let dict = node as? [String: Any],
          only(dict["position"], positionKeys), only(dict["markdownContent"], markdownKeys) else { return false }
  }
  return (draft["connections"] as? [Any] ?? []).allSatisfy { only($0, edgeKeys) }
    && (draft["nodeComments"] as? [Any] ?? []).allSatisfy { only($0, commentKeys) }
}
