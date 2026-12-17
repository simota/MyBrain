import Foundation

// Swift mirror of apps/web/src/domain/types.ts and the `LocalIdeaMapDraft` wire format accepted by
// apps/server-rs (models.rs, `deny_unknown_fields`). Keys, optionality and enum spellings must stay
// identical: the draft is sent verbatim to `/v1/maps:import-local-draft` and `PUT /v1/maps/{id}`,
// and is the payload of the `ideamap.export.v1` JSON export shared with the web app.

public enum NodeType: String, Codable, CaseIterable, Sendable {
  case root, idea, customer, problem, solution, revenue, competitor, risk, mvp, learning
}

public enum CreatedBy: String, Codable, CaseIterable, Sendable {
  case user, ai
}

public enum NodeTone: String, Codable, CaseIterable, Sendable {
  case green, purple, amber, blue, danger, `default`
}

public enum PromptActionId: String, Codable, CaseIterable, Sendable {
  case customerProfile = "customer_profile"
  case problemFrame = "problem_frame"
  case solutionGeneration = "solution_generation"
  case revenueModel = "revenue_model"
  case competitorScan = "competitor_scan"
  case mvpSlice = "mvp_slice"
  case pricingAngle = "pricing_angle"
}

/// One node coordinate: a percentage of the logical canvas (100 = one screenful at zoom 1), always
/// spelled "N%" (docs/specs/node_position_contract.md, shared with the server and the web app).
/// Decoding is the only way in and it canonicalises: "N%" is kept as written, while a JSON number,
/// "N" and "Npx" are read as the same number of percent. Anything else fails to decode.
public struct CanvasPercent: Codable, Equatable, Hashable, Sendable, ExpressibleByStringLiteral {
  /// Larger coordinates are refused; the bound keeps every value printable as plain decimals.
  public static let maxPercent = 1_000_000.0

  public let text: String
  public let value: Double

  /// The canonical coordinate for a number of percent: at most four decimals, no exponent.
  public init?(percent: Double) {
    guard percent.isFinite, abs(percent) <= CanvasPercent.maxPercent else { return nil }
    var digits = String(format: "%.4f", percent)
    while digits.hasSuffix("0") { digits.removeLast() }
    if digits.hasSuffix(".") { digits.removeLast() }
    if digits == "-0" { digits = "0" }
    guard let value = Double(digits) else { return nil }
    self.text = "\(digits)%"
    self.value = value
  }

  /// A coordinate written as text: "N%", "Npx" or "N", where N is `-?digits(.digits)?`.
  public init?(text raw: String) {
    var digits = Substring(raw)
    if digits.hasSuffix("%") { digits = digits.dropLast() } else if digits.hasSuffix("px") { digits = digits.dropLast(2) }
    let unsigned = digits.hasPrefix("-") ? digits.dropFirst() : digits
    let parts = unsigned.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 1 || parts.count == 2,
          parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy { $0.isASCII && $0.isNumber } }),
          let value = Double(digits), abs(value) <= CanvasPercent.maxPercent else { return nil }
    self.text = "\(digits)%"
    self.value = value
  }

  /// For coordinates written in source code, such as `"44%"`; an invalid literal is a programming error.
  public init(stringLiteral raw: String) {
    guard let parsed = CanvasPercent(text: raw) else { preconditionFailure("invalid canvas coordinate literal \(raw)") }
    self = parsed
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    let parsed: CanvasPercent?
    if let raw = try? container.decode(String.self) {
      parsed = CanvasPercent(text: raw)
    } else if (try? container.decode(Bool.self)) != nil {
      parsed = nil
    } else {
      parsed = CanvasPercent(percent: try container.decode(Double.self))
    }
    guard let parsed else {
      throw DecodingError.dataCorruptedError(in: container, debugDescription: "invalid canvas coordinate")
    }
    self = parsed
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(text)
  }
}

/// Distance from the named canvas edge to the card's near edge; the app itself writes `{ left, top }`.
public struct NodePosition: Codable, Equatable, Hashable, Sendable {
  public var left: CanvasPercent?
  public var right: CanvasPercent?
  public var top: CanvasPercent?
  public var bottom: CanvasPercent?

  public init(left: CanvasPercent? = nil, right: CanvasPercent? = nil, top: CanvasPercent? = nil, bottom: CanvasPercent? = nil) {
    self.left = left
    self.right = right
    self.top = top
    self.bottom = bottom
  }

  private enum CodingKeys: String, CodingKey, CaseIterable { case left, right, top, bottom }

  private struct AnyKey: CodingKey {
    var stringValue: String
    var intValue: Int? { nil }
    init(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
  }

  /// Like the server (`deny_unknown_fields`) and the web, a key other than the four edges makes the
  /// position invalid instead of being dropped.
  public init(from decoder: Decoder) throws {
    let keys = try decoder.container(keyedBy: AnyKey.self).allKeys.map(\.stringValue)
    if let unknown = keys.first(where: { CodingKeys(rawValue: $0) == nil }) {
      throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "unknown position key \(unknown)"))
    }
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.init(
      left: try container.decodeIfPresent(CanvasPercent.self, forKey: .left),
      right: try container.decodeIfPresent(CanvasPercent.self, forKey: .right),
      top: try container.decodeIfPresent(CanvasPercent.self, forKey: .top),
      bottom: try container.decodeIfPresent(CanvasPercent.self, forKey: .bottom)
    )
  }

  /// The `{ left: "x%", top: "y%" }` shape every app-authored position uses; values are clamped to
  /// the contract's bound (the canvas clamps its own writes far inside it).
  public static func percent(left: Double, top: Double) -> NodePosition {
    func coordinate(_ value: Double) -> CanvasPercent? {
      CanvasPercent(percent: min(max(value, -CanvasPercent.maxPercent), CanvasPercent.maxPercent))
    }
    return NodePosition(left: coordinate(left), top: coordinate(top))
  }
}

public struct NodeMarkdownContent: Codable, Equatable, Hashable, Sendable {
  public var body: String
  public var updatedAt: String

  public init(body: String, updatedAt: String) {
    self.body = body
    self.updatedAt = updatedAt
  }

  /// Same value as the web's `emptyMarkdownContent()` (`new Date(0).toISOString()`).
  public static let empty = NodeMarkdownContent(body: "", updatedAt: "1970-01-01T00:00:00.000Z")
}

public struct IdeaNode: Codable, Equatable, Hashable, Identifiable, Sendable {
  public var id: String
  public var label: String
  public var displayLabel: String?
  public var type: NodeType?
  public var description: String?
  public var markdownContent: NodeMarkdownContent?
  public var position: NodePosition
  public var parentId: String?
  public var createdBy: CreatedBy
  public var tone: NodeTone?
  public var icon: String?
  public var subitems: [String]?

  public init(
    id: String, label: String, displayLabel: String? = nil, type: NodeType? = nil, description: String? = nil,
    markdownContent: NodeMarkdownContent? = nil, position: NodePosition, parentId: String? = nil,
    createdBy: CreatedBy, tone: NodeTone? = nil, icon: String? = nil, subitems: [String]? = nil
  ) {
    self.id = id
    self.label = label
    self.displayLabel = displayLabel
    self.type = type
    self.description = description
    self.markdownContent = markdownContent
    self.position = position
    self.parentId = parentId
    self.createdBy = createdBy
    self.tone = tone
    self.icon = icon
    self.subitems = subitems
  }
}

public struct MindMapConnection: Codable, Equatable, Hashable, Identifiable, Sendable {
  public var id: String
  public var sourceNodeId: String
  public var targetNodeId: String
  public var kind: String

  public init(id: String, sourceNodeId: String, targetNodeId: String, kind: String = "custom") {
    self.id = id
    self.sourceNodeId = sourceNodeId
    self.targetNodeId = targetNodeId
    self.kind = kind
  }
}

public struct NodeComment: Codable, Equatable, Hashable, Identifiable, Sendable {
  public var id: String
  public var nodeId: String
  public var body: String
  public var commenterLabel: String
  public var createdAtLabel: String
  public var createdAt: String?
  public var scope: String
  public var createdBy: CreatedBy?

  public init(
    id: String, nodeId: String, body: String, commenterLabel: String, createdAtLabel: String,
    createdAt: String? = nil, scope: String, createdBy: CreatedBy? = nil
  ) {
    self.id = id
    self.nodeId = nodeId
    self.body = body
    self.commenterLabel = commenterLabel
    self.createdAtLabel = createdAtLabel
    self.createdAt = createdAt
    self.scope = scope
    self.createdBy = createdBy
  }

  /// Questions written by an external agent through the backend MCP surface.
  public var isMcp: Bool { scope == "mcp" }
  /// Memos the user wrote on this device/web (editable and deletable by the user).
  public var isLocalNote: Bool { scope == "local_note" }
}

public struct LocalIdeaMapDraft: Codable, Equatable, Hashable, Sendable {
  public var version: Int
  public var hasStarted: Bool
  public var theme: String
  public var nodes: [IdeaNode]
  public var connections: [MindMapConnection]
  public var nodeComments: [NodeComment]
  public var selectedNodeId: String
  public var selectedPromptActionId: PromptActionId

  public init(
    version: Int = 1, hasStarted: Bool, theme: String, nodes: [IdeaNode], connections: [MindMapConnection] = [],
    nodeComments: [NodeComment] = [], selectedNodeId: String, selectedPromptActionId: PromptActionId = .customerProfile
  ) {
    self.version = version
    self.hasStarted = hasStarted
    self.theme = theme
    self.nodes = nodes
    self.connections = connections
    self.nodeComments = nodeComments
    self.selectedNodeId = selectedNodeId
    self.selectedPromptActionId = selectedPromptActionId
  }
}

public let untitledCanvasTitle = "無題のキャンバス"

/// Port of `makeRootNode` (apps/web/src/data/seed.ts): a fresh map is just the central theme node.
public func makeRootNode(theme: String) -> IdeaNode {
  IdeaNode(
    id: "root", label: theme, type: .root, description: "入力テーマ",
    position: NodePosition(left: "44%", top: "40%"), createdBy: .ai, icon: "⚛"
  )
}

/// Port of `blankDraft` (apps/web/src/state/useCanvasLibrary.ts).
public func blankDraft(title: String = untitledCanvasTitle) -> LocalIdeaMapDraft {
  LocalIdeaMapDraft(hasStarted: false, theme: title, nodes: [makeRootNode(theme: title)], selectedNodeId: "root")
}
