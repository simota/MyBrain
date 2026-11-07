import Foundation

// Port of computeAutoLayoutTs / childSlotPosition / heightPctOf (apps/web/src/domain/autoLayout.ts).
// The web prefers a Rust→WASM build of the same algorithm and falls back to this TS version; iOS
// uses this native port so "整列" produces the same positions on every surface.

public struct AutoLayoutOptions: Sendable {
  public var showDetails: Bool
  public init(showDetails: Bool = true) { self.showDetails = showDetails }
}

enum LayoutConstants {
  static let colStep = 40.0
  static let gapPct = 8.0
  static let branchGapPct = 14.0
  static let nodeBasePx = 56.0
  static let nodeSubitemPx = 20.0
  static let markdownLinePx = 14.0
  static let maxMarkdownExtraPx = 168.0
  static let markdownWrapChars = 28.0
  static let refCanvasPx = 700.0
}

public func heightPctOf(_ node: IdeaNode, _ options: AutoLayoutOptions = AutoLayoutOptions()) -> Double {
  let subitems = options.showDetails ? Double(node.subitems?.count ?? 0) : 0
  let markdownExtra = options.showDetails
    ? min(Double(markdownVisualLineCount(node)) * LayoutConstants.markdownLinePx, LayoutConstants.maxMarkdownExtraPx) : 0
  return ((LayoutConstants.nodeBasePx + subitems * LayoutConstants.nodeSubitemPx + markdownExtra) / LayoutConstants.refCanvasPx) * 100
}

private func markdownVisualLineCount(_ node: IdeaNode) -> Int {
  guard let body = node.markdownContent?.body.trimmingCharacters(in: .whitespacesAndNewlines), !body.isEmpty else { return 0 }
  // JS `line.length` counts UTF-16 code units.
  return markdownPlainText(body).reduce(0) { sum, line in
    sum + max(1, Int((Double(line.utf16.count) / LayoutConstants.markdownWrapChars).rounded(.up)))
  }
}

/// Slot for a new child of `parent`, one column outward and below any card already in the way.
public func childSlotPosition(_ nodes: [IdeaNode], parent: IdeaNode) -> NodePosition {
  func pointOf(_ node: IdeaNode) -> CanvasPoint { positionToCanvasPoint(node.position) }
  let parentPoint = pointOf(parent)
  let grandParent = parent.parentId.flatMap { id in nodes.first { $0.id == id } }

  let sign: Double
  if let grandParent {
    sign = parentPoint.x >= pointOf(grandParent).x ? 1 : -1
  } else {
    let children = nodes.filter { $0.parentId == parent.id }
    let rightCount = children.filter { pointOf($0).x >= parentPoint.x }.count
    sign = rightCount <= children.count - rightCount ? 1 : -1
  }

  let x = parentPoint.x + sign * LayoutConstants.colStep
  let height = (LayoutConstants.nodeBasePx / LayoutConstants.refCanvasPx) * 100
  let column = nodes
    .filter { abs(pointOf($0).x - x) < LayoutConstants.colStep / 2 }
    .map { (top: pointOf($0).y, bottom: pointOf($0).y + heightPctOf($0)) }
    .sorted { $0.top < $1.top }

  var y = parentPoint.y + heightPctOf(parent) / 2 - height / 2
  for card in column where y < card.bottom + LayoutConstants.gapPct && card.top < y + height + LayoutConstants.gapPct {
    y = card.bottom + LayoutConstants.gapPct
  }
  return pointToPosition(CanvasPoint(x: x, y: y))
}

public func computeAutoLayout(_ nodes: [IdeaNode], options: AutoLayoutOptions = AutoLayoutOptions()) -> [String: NodePosition] {
  var positions: [String: NodePosition] = [:]
  guard !nodes.isEmpty else { return positions }

  let nodeById = Dictionary(nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  let indexOf = Dictionary(nodes.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
  let byIndex: (IdeaNode, IdeaNode) -> Bool = { (indexOf[$0.id] ?? 0) < (indexOf[$1.id] ?? 0) }
  let depths = computeNodeDepths(nodes)
  let depthOf: (String) -> Int = { depths[$0] ?? 0 }

  var heightCache: [String: Double] = [:]
  for node in nodes where heightCache[node.id] == nil { heightCache[node.id] = heightPctOf(node, options) }
  let heightOf: (IdeaNode) -> Double = { heightCache[$0.id] ?? heightPctOf($0, options) }

  let roots = nodes.filter { depthOf($0.id) == 0 }.sorted(by: byIndex)
  let designated = roots.first(where: isRootNode)
  let theme = roots.count == 1 ? roots[0] : designated

  var childrenOf: [String: [IdeaNode]] = [:]
  for node in nodes {
    guard depthOf(node.id) != 0, let parentId = node.parentId else { continue }
    childrenOf[parentId, default: []].append(node)
  }
  if let theme {
    for root in roots where root.id != theme.id { childrenOf[theme.id, default: []].append(root) }
  }
  for key in childrenOf.keys { childrenOf[key]?.sort(by: byIndex) }

  let branches = theme.map { childrenOf[$0.id] ?? [] } ?? roots

  func branchWeight(_ node: IdeaNode) -> Double {
    let children = childrenOf[node.id] ?? []
    if children.isEmpty { return heightOf(node) }
    return children.reduce(0) { $0 + branchWeight($1) }
  }
  let weighted = branches
    .map { (branch: $0, weight: branchWeight($0), index: indexOf[$0.id] ?? 0) }
    .sorted { $0.weight != $1.weight ? $0.weight > $1.weight : $0.index < $1.index }
  var right: [IdeaNode] = []
  var left: [IdeaNode] = []
  var rightWeight = 0.0
  var leftWeight = 0.0
  for item in weighted {
    if rightWeight <= leftWeight {
      right.append(item.branch)
      rightWeight += item.weight
    } else {
      left.append(item.branch)
      leftWeight += item.weight
    }
  }
  right.sort(by: byIndex)
  left.sort(by: byIndex)

  var columns: [String: Double] = [:]
  var centers: [String: Double] = [:]
  let centerGap = theme.map { heightOf($0) + LayoutConstants.gapPct } ?? 0
  let hasChildren: (IdeaNode) -> Bool = { !(childrenOf[$0.id] ?? []).isEmpty }

  func packSide(_ group: [IdeaNode], _ sign: Double) {
    var cursor = 0.0
    var members: [String] = []
    let centerGapIndex = group.count > 1 ? group.count / 2 : -1

    func assign(_ node: IdeaNode, _ depth: Double) -> Double {
      columns[node.id] = sign * depth
      members.append(node.id)
      let height = heightOf(node)
      let children = childrenOf[node.id] ?? []
      if children.isEmpty {
        let center = cursor + height / 2
        cursor += height + LayoutConstants.gapPct
        centers[node.id] = center
        return center
      }
      let childCenters = children.map { assign($0, depth + 1) }
      let center = (childCenters[0] + childCenters[childCenters.count - 1]) / 2
      centers[node.id] = center
      return center
    }

    var gapMid: Double?
    for (index, branch) in group.enumerated() {
      let previousBottom = cursor - LayoutConstants.gapPct
      if index > 0 && (hasChildren(group[index - 1]) || hasChildren(branch)) { cursor += LayoutConstants.branchGapPct }
      if index == centerGapIndex {
        cursor += centerGap
        gapMid = (previousBottom + cursor) / 2
      }
      _ = assign(branch, 1)
    }
    guard !members.isEmpty else { return }
    var top = Double.infinity
    var bottom = -Double.infinity
    for id in members {
      let center = centers[id] ?? 0
      let half = heightOf(nodeById[id]!) / 2
      top = min(top, center - half)
      bottom = max(bottom, center + half)
    }
    let mid = gapMid ?? (top + bottom) / 2
    for id in members { centers[id] = (centers[id] ?? 0) - mid + 50 }
  }
  packSide(right, 1)
  packSide(left, -1)

  if let theme {
    columns[theme.id] = 0
    centers[theme.id] = 50
  }

  var fallback = 0.0
  for node in nodes where columns[node.id] == nil && node.id != theme?.id {
    let height = heightOf(node)
    columns[node.id] = 1
    centers[node.id] = 50 + fallback + height / 2
    fallback += height + LayoutConstants.gapPct
  }

  for node in nodes {
    let column = columns[node.id] ?? 0
    let center = centers[node.id] ?? 50
    positions[node.id] = pointToPosition(CanvasPoint(
      x: 50 + column * LayoutConstants.colStep,
      y: center - heightOf(node) / 2
    ))
  }
  return positions
}
