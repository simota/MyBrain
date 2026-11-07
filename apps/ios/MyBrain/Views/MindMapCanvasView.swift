import MyBrainKit
import SwiftUI

/// The mind-map canvas: parent/child links and custom connections drawn under positioned node
/// cards, one-finger pan on empty space, pinch to zoom anywhere, drag a card to move it (one undo
/// entry per drag), tap to select, tap the selected card to open the Thinking Panel, long-press for
/// node actions. Positions are read/written in the shared canvas-% model via CanvasMetrics.
@MainActor
struct MindMapCanvasView: View {
  let editor: IdeaMapEditor
  @Binding var viewport: CanvasViewport
  @Binding var connectMode: Bool
  let showDetails: Bool
  let onOpenPanel: () -> Void
  let onAddChild: (String) -> Void
  /// Double-tap on empty canvas: a standalone (parentless) idea at that point.
  let onAddStandalone: (NodePosition) -> Void
  let onSizeChange: (CGSize) -> Void

  @Environment(\.palette) private var palette
  @State private var panStart: CanvasViewport?
  @State private var zoomStart: CanvasViewport?
  @State private var drag: DragState?

  private struct DragState: Equatable {
    let id: String
    let origin: ScreenPoint
  }

  private struct Link: Identifiable {
    let id: String
    let from: CGPoint
    let to: CGPoint
    let custom: Bool
    let active: Bool
    let depth: Int
    var color: Color = .gray
    var lineWidth: CGFloat = 2.4
    var dash: [CGFloat] = []
  }

  var body: some View {
    GeometryReader { geometry in
      let frames = Dictionary(editor.nodes.map { ($0.id, CanvasMetrics.contentFrame(for: $0, showDetails: showDetails)) },
                              uniquingKeysWith: { first, _ in first })
      let depths = computeNodeDepths(editor.nodes)
      let links = makeLinks(frames: frames, depths: depths)
      let mcpCounts = Dictionary(grouping: editor.nodeComments.filter(\.isMcp), by: \.nodeId).mapValues(\.count)

      ZStack(alignment: .topLeading) {
        Rectangle()
          .fill(palette.map { Color($0.background) } ?? Color(.systemBackground))
          .contentShape(Rectangle())
          .gesture(panGesture)
          .onTapGesture(count: 2, coordinateSpace: .named("canvas")) { location in
            let content = viewport.toContent(ScreenPoint(x: location.x, y: location.y))
            let origin = ScreenPoint(x: content.x - CanvasMetrics.cardWidth / 2, y: content.y - 28)
            onAddStandalone(CanvasMetrics.position(forContentOrigin: origin, snap: true))
          }
          .onTapGesture { connectMode = false }
          .accessibilityHidden(true)

        // Everything the renderer needs is precomputed: the closure only draws plain values.
        Canvas { context, _ in
          for link in links {
            var path = Path()
            let midX = (link.from.x + link.to.x) / 2
            path.move(to: link.from)
            path.addCurve(to: link.to, control1: CGPoint(x: midX, y: link.from.y), control2: CGPoint(x: midX, y: link.to.y))
            context.stroke(path, with: .color(link.color), style: StrokeStyle(lineWidth: link.lineWidth, lineCap: .round, dash: link.dash))
          }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)

        ForEach(editor.nodes) { node in
          if let frame = frames[node.id] {
            let center = viewport.toScreen(ScreenPoint(x: frame.midX, y: frame.midY))
            NodeCardView(
              node: node, width: frame.width, height: frame.height,
              selected: node.id == editor.selectedNodeId, root: isRootNode(node),
              depth: depths[node.id] ?? 0, showDetails: showDetails, mcpCount: mcpCounts[node.id] ?? 0,
              dragging: drag?.id == node.id
            )
            .scaleEffect(viewport.zoom)
            .onTapGesture { tap(node) }
            .gesture(nodeDrag(node, frame: frame))
            .contextMenu { menu(for: node) }
            .accessibilityAction(named: "子ノードを追加") { onAddChild(node.id) }
            .accessibilityAction(named: "Thinking Panelで開く") { editor.selectNode(node.id); onOpenPanel() }
            .accessibilityAction(named: "削除") { _ = editor.deleteNode(node.id) }
            // Last, so the context-menu preview and hit area are the card, not the whole canvas.
            .position(x: center.x, y: center.y)
          }
        }
      }
      .coordinateSpace(.named("canvas"))
      .simultaneousGesture(magnifyGesture)
      .clipped()
      .onAppear { onSizeChange(geometry.size) }
      .onChange(of: geometry.size) { _, size in onSizeChange(size) }
      .accessibilityElement(children: .contain)
      .accessibilityLabel("思考キャンバス領域")
    }
  }

  // MARK: Links

  private func makeLinks(frames: [String: ScreenRect], depths: [String: Int]) -> [Link] {
    func center(_ id: String) -> CGPoint? {
      guard let frame = frames[id] else { return nil }
      let point = viewport.toScreen(ScreenPoint(x: frame.midX, y: frame.midY))
      return CGPoint(x: point.x, y: point.y)
    }
    let selected = editor.selectedNodeId
    var links: [Link] = editor.nodes.compactMap { node in
      guard let parent = node.parentId, let from = center(parent), let to = center(node.id) else { return nil }
      return Link(id: "tree-\(node.id)", from: from, to: to, custom: false,
                  active: node.id == selected || parent == selected, depth: depths[node.id] ?? 1)
    }
    links += editor.connections.compactMap { connection in
      guard let from = center(connection.sourceNodeId), let to = center(connection.targetNodeId) else { return nil }
      return Link(id: connection.id, from: from, to: to, custom: true,
                  active: connection.sourceNodeId == selected || connection.targetNodeId == selected, depth: 0)
    }
    let scale = max(viewport.zoom, 0.5)
    return links.map { link in
      var styled = link
      styled.color = linkColor(link)
      styled.lineWidth = CGFloat((link.custom ? 3.2 : (link.active ? 3.8 : 2.4)) * scale)
      styled.dash = link.custom ? [CGFloat(8 * viewport.zoom), CGFloat(3.5 * viewport.zoom)] : []
      return styled
    }
  }

  private func linkColor(_ link: Link) -> Color {
    guard let palette else { return link.custom ? .purple.opacity(0.7) : .secondary.opacity(0.5) }
    if link.custom { return Color(palette.connectorCustom) }
    if link.active { return Color(palette.connectorActive) }
    let strokes = palette.depthStrokes
    return Color(strokes[max(0, link.depth - 1) % max(strokes.count, 1)])
  }

  // MARK: Gestures

  private var panGesture: some Gesture {
    DragGesture(minimumDistance: 1, coordinateSpace: .named("canvas"))
      .onChanged { value in
        let start = panStart ?? viewport
        if panStart == nil { panStart = viewport }
        viewport = CanvasViewport(offsetX: start.offsetX + value.translation.width,
                                  offsetY: start.offsetY + value.translation.height, zoom: start.zoom)
      }
      .onEnded { _ in panStart = nil }
  }

  private var magnifyGesture: some Gesture {
    MagnifyGesture()
      .onChanged { value in
        let start = zoomStart ?? viewport
        if zoomStart == nil { zoomStart = viewport }
        viewport = start.zoomed(by: value.magnification, around: ScreenPoint(x: value.startLocation.x, y: value.startLocation.y))
      }
      .onEnded { _ in zoomStart = nil }
  }

  private func nodeDrag(_ node: IdeaNode, frame: ScreenRect) -> some Gesture {
    DragGesture(minimumDistance: 6, coordinateSpace: .named("canvas"))
      .onChanged { value in
        if drag?.id != node.id {
          drag = DragState(id: node.id, origin: ScreenPoint(x: frame.x, y: frame.y))
          editor.beginMove(node.id)
        }
        guard let origin = drag?.origin else { return }
        editor.updateMove(node.id, to: CanvasMetrics.position(forContentOrigin: moved(origin, value.translation), snap: false))
      }
      .onEnded { value in
        guard let origin = drag?.origin, drag?.id == node.id else { return }
        editor.commitMove(node.id, to: CanvasMetrics.position(forContentOrigin: moved(origin, value.translation), snap: true))
        drag = nil
      }
  }

  private func moved(_ origin: ScreenPoint, _ translation: CGSize) -> ScreenPoint {
    ScreenPoint(x: origin.x + translation.width / viewport.zoom, y: origin.y + translation.height / viewport.zoom)
  }

  private func tap(_ node: IdeaNode) {
    if connectMode {
      if node.id != editor.selectedNodeId { editor.addConnection(from: editor.selectedNodeId, to: node.id) }
      connectMode = false
    } else if node.id == editor.selectedNodeId {
      onOpenPanel()
    } else {
      editor.selectNode(node.id)
    }
  }

  @ViewBuilder private func menu(for node: IdeaNode) -> some View {
    Button { onAddChild(node.id) } label: { Label("子ノードを追加", systemImage: "plus") }
    Button { editor.selectNode(node.id); onOpenPanel() } label: { Label("Thinking Panelで開く", systemImage: "sidebar.right") }
    Button { editor.selectNode(node.id); connectMode = true } label: { Label("ここから接続を作成", systemImage: "link") }
    if editor.canDelete(node.id) {
      Divider()
      Button(role: .destructive) { editor.deleteNode(node.id) } label: { Label("削除（子ノードを含む）", systemImage: "trash") }
    }
  }
}

/// One node card. Its size is fixed by the shared layout model (CanvasMetrics) so maps keep their
/// spacing; zooming the canvas is the way to enlarge it, so the card caps its own Dynamic Type size.
@MainActor
struct NodeCardView: View {
  let node: IdeaNode
  let width: Double
  let height: Double
  let selected: Bool
  let root: Bool
  let depth: Int
  let showDetails: Bool
  let mcpCount: Int
  let dragging: Bool

  @Environment(\.palette) private var palette

  var body: some View {
    let marker = deriveNodeDisplayMarker(node)
    let tone = palette.map { Color($0.tone(effectiveTone(node))) } ?? .secondary
    let excerpt = showDetails ? Array(markdownPlainText(node.markdownContent?.body ?? "").prefix(12)) : []
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 4) {
        Text(marker.icon).foregroundStyle(tone)
        Text(node.label)
          .font(.system(size: root ? 15 : 13, weight: .semibold))
          .lineLimit(1)
        Spacer(minLength: 0)
        if mcpCount > 0 {
          Text("MCP \(mcpCount)")
            .font(.system(size: 9, weight: .bold))
            .padding(.horizontal, 4)
            .background(Capsule().fill(tone.opacity(0.18)))
        }
      }
      Text(subtitle(marker))
        .font(.system(size: 11))
        .foregroundStyle(.secondary)
        .lineLimit(1)
      if showDetails {
        ForEach(Array((node.subitems ?? []).enumerated()), id: \.offset) { _, item in
          Text("・\(item)").font(.system(size: 11)).lineLimit(1).frame(height: 18, alignment: .leading)
        }
        ForEach(Array(excerpt.enumerated()), id: \.offset) { _, line in
          Text(line).font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1)
        }
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .frame(width: width, height: height, alignment: .topLeading)
    .clipped()
    .background(
      RoundedRectangle(cornerRadius: 12)
        .fill(palette.map { Color($0.surface) } ?? Color(.secondarySystemBackground))
        .shadow(color: .black.opacity(dragging ? 0.25 : 0.08), radius: dragging ? 10 : 3, y: dragging ? 6 : 2)
    )
    .overlay(alignment: .leading) {
      RoundedRectangle(cornerRadius: 2).fill(tone).frame(width: 4).padding(.vertical, 8)
    }
    .overlay(
      RoundedRectangle(cornerRadius: 12)
        .strokeBorder(selected ? (palette.map { Color($0.primary) } ?? .accentColor) : (palette.map { Color($0.border) } ?? .gray.opacity(0.3)),
                      lineWidth: selected ? 2.5 : 1)
    )
    .foregroundStyle(palette.map { Color($0.textPrimary) } ?? .primary)
    .dynamicTypeSize(...DynamicTypeSize.large)
    .contentShape(RoundedRectangle(cornerRadius: 12))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(accessibilityText(marker))
    .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    .accessibilityHint(selected ? "ダブルタップでThinking Panelを開きます" : "ダブルタップで選択します")
  }

  private func subtitle(_ marker: NodeDisplayMarker) -> String {
    let parts = [marker.label, node.description ?? ""].filter { !$0.isEmpty }
    return parts.isEmpty ? (root ? "中心テーマ" : " ") : parts.joined(separator: "・")
  }

  private func accessibilityText(_ marker: NodeDisplayMarker) -> String {
    var parts = [root ? "中心テーマ \(node.label)" : node.label]
    if !marker.label.isEmpty { parts.append(marker.label) }
    if let description = node.description, !description.isEmpty { parts.append(description) }
    if let subitems = node.subitems, !subitems.isEmpty { parts.append("詳細 \(subitems.joined(separator: "、"))") }
    if mcpCount > 0 { parts.append("MCPからの問い \(mcpCount)件") }
    parts.append("階層 \(depth)")
    return parts.joined(separator: "、")
  }
}
