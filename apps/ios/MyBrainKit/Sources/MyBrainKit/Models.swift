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

/// A CSS coordinate as the web app stores it: usually a string such as `"44%"`, occasionally a number.
public enum CSSCoordinate: Codable, Equatable, Hashable, Sendable {
  case string(String)
  case number(Double)

  public init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if let number = try? container.decode(Double.self) {
      self = .number(number)
    } else {
      self = .string(try container.decode(String.self))
    }
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .string(let value): try container.encode(value)
    case .number(let value): try container.encode(value)
    }
  }

  /// Valid when finite and, for strings, matching the server's `^-?\d+(?:\.\d+)?(?:%|px)?$`.
  public var isValid: Bool {
    switch self {
    case .number(let value): return value.isFinite
    case .string(let raw): return CSSCoordinate.matchesPattern(raw)
    }
  }

  /// `parseFloat` semantics for the strings the app writes ("44%", "-12%", "100px").
  public var numericValue: Double? {
    switch self {
    case .number(let value): return value.isFinite ? value : nil
    case .string(let raw):
      guard CSSCoordinate.matchesPattern(raw) else { return Double(raw) }
      var trimmed = raw
      if trimmed.hasSuffix("%") { trimmed.removeLast() } else if trimmed.hasSuffix("px") { trimmed.removeLast(2) }
      return Double(trimmed)
    }
  }

  static func matchesPattern(_ raw: String) -> Bool {
    var chars = Substring(raw)
    if chars.hasSuffix("%") { chars = chars.dropLast() } else if chars.hasSuffix("px") { chars = chars.dropLast(2) }
    if chars.hasPrefix("-") { chars = chars.dropFirst() }
    let parts = chars.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 1 || parts.count == 2 else { return false }
    return parts.allSatisfy { !$0.isEmpty && $0.allSatisfy { $0.isASCII && $0.isNumber } }
  }
}

public struct NodePosition: Codable, Equatable, Hashable, Sendable {
  public var left: CSSCoordinate?
  public var right: CSSCoordinate?
  public var top: CSSCoordinate?
  public var bottom: CSSCoordinate?

  public init(left: CSSCoordinate? = nil, right: CSSCoordinate? = nil, top: CSSCoordinate? = nil, bottom: CSSCoordinate? = nil) {
    self.left = left
    self.right = right
    self.top = top
    self.bottom = bottom
  }

  /// Convenience for the `{ left: "x%", top: "y%" }` shape every app-authored position uses.
  public static func percent(left: Double, top: Double) -> NodePosition {
    NodePosition(left: .string("\(jsNumber(left))%"), top: .string("\(jsNumber(top))%"))
  }

  public var isValid: Bool {
    [left, right, top, bottom].allSatisfy { $0?.isValid ?? true }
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
    position: NodePosition(left: .string("44%"), top: .string("40%")), createdBy: .ai, icon: "⚛"
  )
}

/// Port of `blankDraft` (apps/web/src/state/useCanvasLibrary.ts).
public func blankDraft(title: String = untitledCanvasTitle) -> LocalIdeaMapDraft {
  LocalIdeaMapDraft(hasStarted: false, theme: title, nodes: [makeRootNode(theme: title)], selectedNodeId: "root")
}

/// Formats a number the way JavaScript's `String(number)` does for the values the app produces
/// (integers without a trailing ".0", otherwise the shortest round-trip representation).
public func jsNumber(_ value: Double) -> String {
  if value == value.rounded(), abs(value) < 1e15 {
    let integer = Int(value)
    return integer == 0 ? "0" : String(integer)
  }
  return String(value)
}
