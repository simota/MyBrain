import Foundation

// Port of `persistedMapDraft` / `remoteMapSummary` (apps/web/src/lib/persistence.ts): converts the
// server's normalized `PersistedMapDocument` (snake_case DB rows, upper-case enums, numeric
// positions + `rich_content_json`) back into the `LocalIdeaMapDraft` shape the editor works on.
// Loading must produce exactly what the editor re-emits, otherwise merely opening a map re-saves it.

public enum PersistedMapMapper {
  static func int(_ value: Any?) -> Int? {
    switch value {
    case let value as Int: return value
    case let value as Double where value.isFinite && value == value.rounded(): return Int(value)
    case let value as NSNumber: return value.intValue
    default: return nil
    }
  }

  static func number(_ value: Any?) -> Double? {
    switch value {
    case let value as Double: return value.isFinite ? value : nil
    case let value as Int: return Double(value)
    case let value as NSNumber: return value.doubleValue
    default: return nil
    }
  }

  static func string(_ value: Any?, _ fallback: String = "") -> String { value as? String ?? fallback }

  static func enumValue<T: RawRepresentable>(_ value: Any?, _ fallback: T) -> T where T.RawValue == String {
    guard let raw = value as? String, let parsed = T(rawValue: raw.lowercased()) else { return fallback }
    return parsed
  }

  public static func summary(_ value: Any) -> RemoteMapSummary? {
    guard let map = value as? [String: Any], let id = map["id"] as? String, let title = map["title"] as? String else { return nil }
    return RemoteMapSummary(
      id: id, importId: map["import_client_id"] as? String, title: title,
      revision: int(map["revision"]) ?? 0, updatedAt: map["updated_at"] as? String ?? iso8601Now()
    )
  }

  static func position(_ value: Any?) -> NodePosition? {
    guard let dict = value as? [String: Any] else { return nil }
    var position = NodePosition()
    for (key, raw) in dict {
      let coordinate: CanvasPercent?
      if let text = raw as? String {
        coordinate = CanvasPercent(text: text)
      } else if let number = number(raw), !(raw is Bool) {
        coordinate = CanvasPercent(percent: number)
      } else {
        coordinate = nil
      }
      guard let coordinate else { return nil }
      switch key {
      case "left": position.left = coordinate
      case "right": position.right = coordinate
      case "top": position.top = coordinate
      case "bottom": position.bottom = coordinate
      default: return nil
      }
    }
    return position
  }

  public static func loadedMap(_ value: Any) -> LoadedRemoteMap? {
    guard let root = value as? [String: Any], let map = root["map"] as? [String: Any], let mapId = map["id"] as? String else { return nil }
    let rawNodes = (root["nodes"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    let rawEdges = (root["edges"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    let rawComments = (root["node_comments"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    var idsByDbId: [String: String] = [:]
    for node in rawNodes {
      let dbId = string(node["id"])
      idsByDbId[dbId] = string(node["local_id"], dbId)
    }

    var nodes: [IdeaNode] = rawNodes.enumerated().map { index, node in
      let id = string(node["local_id"], string(node["id"], "remote-node-\(index)"))
      let rich = node["rich_content_json"] as? [String: Any]
      let markdown: NodeMarkdownContent
      if let body = rich?["body"] as? String {
        markdown = NodeMarkdownContent(body: body, updatedAt: rich?["updatedAt"] as? String ?? iso8601Now())
      } else {
        markdown = .empty
      }
      let tone = (rich?["tone"] as? String).flatMap(NodeTone.init(rawValue:))
      let subitems = (rich?["subitems"] as? [Any]).map { $0.compactMap { $0 as? String } }
      // Rows without a stored position fall back to the numeric columns (the same canvas percent).
      let position = position(rich?["position"]) ?? NodePosition(
        left: number(node["position_x"]).flatMap(CanvasPercent.init(percent:)) ?? CanvasPercent(percent: 50),
        top: number(node["position_y"]).flatMap(CanvasPercent.init(percent:)) ?? CanvasPercent(percent: 10)
      )
      return IdeaNode(
        id: id, label: string(node["label"], "Untitled node"), displayLabel: rich?["displayLabel"] as? String,
        type: enumValue(node["type"], NodeType.idea), description: string(node["description"]),
        markdownContent: markdown, position: position, parentId: idsByDbId[string(node["parent_id"])],
        createdBy: enumValue(node["created_by"], CreatedBy.user), tone: tone, icon: rich?["icon"] as? String,
        subitems: subitems
      )
    }
    let title = string(map["title"], "Untitled map")
    if nodes.isEmpty {
      nodes = [IdeaNode(id: "root", label: title, type: .root, description: "", markdownContent: .empty,
                        position: NodePosition(left: "50%", top: "10%"), createdBy: .user)]
    }
    let nodeIds = Set(nodes.map(\.id))
    let connections: [MindMapConnection] = rawEdges.enumerated().compactMap { index, edge in
      guard let source = idsByDbId[string(edge["source_node_id"])], let target = idsByDbId[string(edge["target_node_id"])] else { return nil }
      return MindMapConnection(id: string(edge["local_id"], string(edge["id"], "remote-edge-\(index)")), sourceNodeId: source, targetNodeId: target)
    }
    let comments: [NodeComment] = rawComments.enumerated().compactMap { index, comment in
      guard let nodeId = idsByDbId[string(comment["node_id"])], nodeIds.contains(nodeId) else { return nil }
      let createdAt = string(comment["created_at"], iso8601Now())
      return NodeComment(
        id: string(comment["local_id"], string(comment["id"], "remote-comment-\(index)")), nodeId: nodeId,
        body: string(comment["body"]), commenterLabel: string(comment["commenter_label"], "MCP"),
        createdAtLabel: string(comment["created_at_label"], createdAt), createdAt: createdAt,
        scope: string(comment["scope"], "mcp"), createdBy: enumValue(comment["created_by"], CreatedBy.user)
      )
    }
    let selected = idsByDbId[string(map["selected_node_id"])] ?? nodes[0].id
    let draft = LocalIdeaMapDraft(
      hasStarted: true, theme: title, nodes: nodes, connections: connections, nodeComments: comments,
      selectedNodeId: nodeIds.contains(selected) ? selected : nodes[0].id,
      selectedPromptActionId: PromptActionId(rawValue: string(map["selected_prompt_action_id"])) ?? .customerProfile
    )
    return LoadedRemoteMap(draft: draft, remote: RemoteMapRef(mapId: mapId, revision: int(map["revision"])),
                           updatedAt: map["updated_at"] as? String)
  }
}
