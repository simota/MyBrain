import Foundation

// Port of the pure parts of apps/web/src/components/canvas/MindMapCanvas.geometry.ts.
// Node positions are stored in canvas % (100% ≈ one screenful at zoom 1) so maps edited on iOS and
// on the web/desktop open in the same arrangement.

public struct CanvasPoint: Equatable, Sendable {
  public var x: Double
  public var y: Double
  public init(x: Double, y: Double) { self.x = x; self.y = y }
}

public enum CanvasBounds {
  public static let minX = -400.0
  public static let maxX = 500.0
  public static let minY = -300.0
  public static let maxY = 400.0
}

public enum ViewportLimits {
  public static let minZoom = 0.25
  public static let maxZoom = 2.5
  public static let fitMaxZoom = 1.0
}

public func clamp(_ value: Double, _ lower: Double, _ upper: Double) -> Double { min(max(value, lower), upper) }

/// Top-left corner of a node in canvas %. `halfSize` is half the card size in canvas % and is only
/// needed for right/bottom anchored positions (which measure to the card's far edge).
public func positionToCanvasPoint(_ position: NodePosition, halfSize: CanvasPoint = CanvasPoint(x: 0, y: 0)) -> CanvasPoint {
  let x: Double
  if case .string = position.left, let left = position.left?.numericValue {
    x = left
  } else if case .string = position.right, let right = position.right?.numericValue {
    x = 100 - right - halfSize.x * 2
  } else {
    x = 50
  }
  let y: Double
  if case .string = position.top, let top = position.top?.numericValue {
    y = top
  } else if case .string = position.bottom, let bottom = position.bottom?.numericValue {
    y = 100 - bottom - halfSize.y * 2
  } else {
    y = 50
  }
  return CanvasPoint(x: x, y: y)
}

/// Clamp to the canvas bounds, snap to whole %, and always emit `{ left, top }`.
public func pointToPosition(_ point: CanvasPoint) -> NodePosition {
  NodePosition.percent(
    left: jsRound(clamp(point.x, CanvasBounds.minX, CanvasBounds.maxX)),
    top: jsRound(clamp(point.y, CanvasBounds.minY, CanvasBounds.maxY))
  )
}

/// JavaScript `Math.round`: halves round toward +∞ (−2.5 → −2), unlike Swift's schoolbook rounding.
public func jsRound(_ value: Double) -> Double { (value + 0.5).rounded(.down) }
