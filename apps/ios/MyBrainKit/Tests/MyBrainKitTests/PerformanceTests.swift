import Foundation
import XCTest
@testable import MyBrainKit

/// Upper-bound checks at the product limits (200 nodes / 400 connections / 400 comments). The
/// thresholds are deliberately loose (CI noise); the measured values are printed for the report.
final class PerformanceTests: XCTestCase {
  private func maxDraft() -> LocalIdeaMapDraft {
    var draft = blankDraft(title: "上限テスト")
    draft.hasStarted = true
    for index in 1..<DraftLimits.maxNodes {
      let parent = index < 10 ? "root" : "n\(index / 10)"
      draft.nodes.append(IdeaNode(
        id: "n\(index)", label: "ノード\(index)", description: String(repeating: "説明", count: 20),
        markdownContent: NodeMarkdownContent(body: "# 見出し\n- 項目\n" + String(repeating: "本文", count: 200), updatedAt: "2026-11-07T00:00:00.000Z"),
        position: .percent(left: Double(index % 40), top: Double(index / 40)), parentId: parent, createdBy: .user,
        subitems: ["a", "b", "c"]
      ))
    }
    draft.connections = (0..<DraftLimits.maxConnections).map {
      MindMapConnection(id: "c\($0)", sourceNodeId: "n\($0 % 199 + 1)", targetNodeId: "n\(($0 * 7) % 199 + 1)")
    }
    draft.nodeComments = (0..<DraftLimits.maxComments).map {
      NodeComment(id: "k\($0)", nodeId: "n\($0 % 199 + 1)", body: "コメント\($0)", commenterLabel: "自分", createdAtLabel: "2026-11-07 00:00", scope: "local_note")
    }
    return draft
  }

  private func time(_ label: String, _ block: () -> Void) -> Double {
    let start = Date()
    block()
    let elapsed = Date().timeIntervalSince(start) * 1000
    print(String(format: "[perf] %@: %.1f ms", label, elapsed))
    return elapsed
  }

  func testOperationsAtProductLimitsStayInteractive() throws {
    let draft = maxDraft()
    XCTAssertNil(validateDraft(draft))
    XCTAssertLessThan(time("validateDraft(max)") { _ = validateDraft(draft) }, 250)
    XCTAssertLessThan(time("computeAutoLayout(200 nodes)") { _ = computeAutoLayout(draft.nodes) }, 250)
    XCTAssertLessThan(time("buildExportMarkdown(max)") { _ = buildExportMarkdown(draft) }, 500)
    XCTAssertLessThan(time("encode export JSON(max)") { _ = try? encodeIdeaMapExport(draft) }, 250)
    let editor = IdeaMapEditor(draft: draft)
    XCTAssertLessThan(time("editor edit + history (200 nodes)") { editor.editDescription("n5", "更新") }, 100)
    XCTAssertLessThan(time("fit-to-view(200 nodes)") { _ = CanvasMetrics.fit(draft.nodes, in: 390, 844) }, 50)
    let data = try JSONEncoder().encode(draft)
    print("[perf] max draft JSON size: \(data.count) bytes")
  }
}
