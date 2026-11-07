import Foundation

// Screen geometry of the iOS canvas. Positions stay in canvas % (shared with web/desktop); iOS
// renders them on a fixed logical plane where 100% × 100% = 1000 × 700 pt. 700 pt equals the web
// auto-layout's REF_CANVAS_PX, so a card's height in pt is exactly `heightPctOf(node) × 7` and laid
// out maps keep the spacing the layout algorithm intended.

public struct ScreenPoint: Equatable, Sendable {
  public var x: Double
  public var y: Double
  public init(x: Double, y: Double) { self.x = x; self.y = y }
}

public struct ScreenRect: Equatable, Sendable {
  public var x: Double
  public var y: Double
  public var width: Double
  public var height: Double
  public init(x: Double, y: Double, width: Double, height: Double) { self.x = x; self.y = y; self.width = width; self.height = height }
  public var midX: Double { x + width / 2 }
  public var midY: Double { y + height / 2 }
  public var maxX: Double { x + width }
  public var maxY: Double { y + height }
}

/// Pan offset (screen pt) and zoom. Ephemeral UI state, never persisted (same as the web).
public struct CanvasViewport: Equatable, Sendable {
  public var offsetX: Double
  public var offsetY: Double
  public var zoom: Double
  public init(offsetX: Double = 0, offsetY: Double = 0, zoom: Double = 1) { self.offsetX = offsetX; self.offsetY = offsetY; self.zoom = zoom }

  public func toScreen(_ point: ScreenPoint) -> ScreenPoint {
    ScreenPoint(x: point.x * zoom + offsetX, y: point.y * zoom + offsetY)
  }

  public func toContent(_ point: ScreenPoint) -> ScreenPoint {
    ScreenPoint(x: (point.x - offsetX) / zoom, y: (point.y - offsetY) / zoom)
  }

  /// Zooms by `factor` keeping the content under `anchor` (screen pt) fixed, clamped to the zoom limits.
  public func zoomed(by factor: Double, around anchor: ScreenPoint) -> CanvasViewport {
    let nextZoom = clamp(zoom * factor, ViewportLimits.minZoom, ViewportLimits.maxZoom)
    let content = toContent(anchor)
    return CanvasViewport(offsetX: anchor.x - content.x * nextZoom, offsetY: anchor.y - content.y * nextZoom, zoom: nextZoom)
  }
}

public enum CanvasMetrics {
  public static let ptPerPercentX = 10.0
  public static let ptPerPercentY = 7.0
  public static let cardWidth = 168.0
  public static let rootCardWidth = 200.0
  public static let fitPadding = 24.0

  public static func cardWidth(for node: IdeaNode) -> Double { isRootNode(node) ? rootCardWidth : cardWidth }

  public static func cardHeight(for node: IdeaNode, showDetails: Bool = true) -> Double {
    heightPctOf(node, AutoLayoutOptions(showDetails: showDetails)) * ptPerPercentY
  }

  /// Card frame in content pt (before pan/zoom).
  public static func contentFrame(for node: IdeaNode, showDetails: Bool = true) -> ScreenRect {
    let width = cardWidth(for: node)
    let height = cardHeight(for: node, showDetails: showDetails)
    let half = CanvasPoint(x: width / 2 / ptPerPercentX, y: height / 2 / ptPerPercentY)
    let point = positionToCanvasPoint(node.position, halfSize: half)
    return ScreenRect(x: point.x * ptPerPercentX, y: point.y * ptPerPercentY, width: width, height: height)
  }

  /// Position for a card whose top-left corner is at `contentOrigin` (content pt). `snap` matches the
  /// web drag/auto-layout output (whole %, `{left, top}`); unsnapped is used for live drag frames.
  public static func position(forContentOrigin origin: ScreenPoint, snap: Bool) -> NodePosition {
    let point = CanvasPoint(x: origin.x / ptPerPercentX, y: origin.y / ptPerPercentY)
    if snap { return pointToPosition(point) }
    let x = (clamp(point.x, CanvasBounds.minX, CanvasBounds.maxX) * 10).rounded() / 10
    let y = (clamp(point.y, CanvasBounds.minY, CanvasBounds.maxY) * 10).rounded() / 10
    return NodePosition.percent(left: x, top: y)
  }

  public static func contentBounds(_ nodes: [IdeaNode], showDetails: Bool = true) -> ScreenRect? {
    let frames = nodes.map { contentFrame(for: $0, showDetails: showDetails) }
    guard let first = frames.first else { return nil }
    var minX = first.x, minY = first.y, maxX = first.maxX, maxY = first.maxY
    for frame in frames.dropFirst() {
      minX = min(minX, frame.x)
      minY = min(minY, frame.y)
      maxX = max(maxX, frame.maxX)
      maxY = max(maxY, frame.maxY)
    }
    return ScreenRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
  }

  /// Fit-to-view: frames every card with padding, never magnifying past 1× (web FIT_MAX_ZOOM).
  public static func fit(_ nodes: [IdeaNode], in width: Double, _ height: Double, showDetails: Bool = true) -> CanvasViewport {
    guard let bounds = contentBounds(nodes, showDetails: showDetails), width > 0, height > 0 else { return CanvasViewport() }
    let available = (width: max(1, width - fitPadding * 2), height: max(1, height - fitPadding * 2))
    let zoom = clamp(min(available.width / max(bounds.width, 1), available.height / max(bounds.height, 1)),
                     ViewportLimits.minZoom, ViewportLimits.fitMaxZoom)
    return CanvasViewport(offsetX: width / 2 - bounds.midX * zoom, offsetY: height / 2 - bounds.midY * zoom, zoom: zoom)
  }

  /// Centres one node at the current zoom (used after search / selection from the outline).
  public static func center(_ node: IdeaNode, in viewport: CanvasViewport, width: Double, height: Double) -> CanvasViewport {
    let frame = contentFrame(for: node)
    return CanvasViewport(offsetX: width / 2 - frame.midX * viewport.zoom, offsetY: height / 2 - frame.midY * viewport.zoom, zoom: viewport.zoom)
  }
}
