import Foundation
import XCTest
@testable import MyBrainKit

final class ModelCodingTests: XCTestCase {
  func testDecodesWebDraftAndOmitsAbsentKeysWhenEncoding() throws {
    let json = #"{"version":1,"hasStarted":true,"theme":"t","selectedNodeId":"root","selectedPromptActionId":"mvp_slice","nodes":[{"id":"root","label":"t","position":{"left":"44%","top":12.5},"createdBy":"user"}],"connections":[],"nodeComments":[]}"#
    let draft = try JSONDecoder().decode(LocalIdeaMapDraft.self, from: Data(json.utf8))
    XCTAssertEqual(draft.nodes[0].position.left, "44%")
    XCTAssertEqual(draft.nodes[0].position.top, "12.5%", "a JSON number is read as canvas percent")
    XCTAssertEqual(draft.selectedPromptActionId, .mvpSlice)
    let encoded = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(draft)) as? [String: Any])
    let node = try XCTUnwrap((encoded["nodes"] as? [[String: Any]])?.first)
    XCTAssertEqual(Set(node.keys), ["id", "label", "position", "createdBy"], "nil optionals must be omitted (server denies unknown/null fields)")
    XCTAssertEqual(Set((node["position"] as? [String: Any])?.keys ?? [:].keys), ["left", "top"])
  }

  /// The cases the server and the web app assert too (docs/specs/node_position_contract.md).
  func testCoordinatesFollowTheSharedPositionContract() throws {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../../docs/specs/node_position_cases.json").standardizedFileURL
    let cases = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url), options: .fragmentsAllowed) as? [String: Any])
    XCTAssertEqual(cases["maxPercent"] as? Double, CanvasPercent.maxPercent)
    // Each input is decoded on its own, exactly as it would arrive inside a draft.
    func decode<T: Decodable>(_ type: T.Type, _ value: Any) -> T? {
      guard let data = try? JSONSerialization.data(withJSONObject: [value], options: .fragmentsAllowed) else { return nil }
      return (try? JSONDecoder().decode([T].self, from: data))?.first
    }
    for item in try XCTUnwrap(cases["canonical"] as? [[String: Any]]) {
      let input = try XCTUnwrap(item["input"]), output = try XCTUnwrap(item["output"] as? String)
      let parsed = decode(CanvasPercent.self, input)
      XCTAssertEqual(parsed?.text, output, "\(input)")
      XCTAssertEqual(decode(CanvasPercent.self, output), parsed, "canonical text is stable: \(output)")
      let encoded = try JSONEncoder().encode([parsed])
      XCTAssertEqual(String(decoding: encoded, as: UTF8.self), "[\"\(output)\"]")
    }
    for input in try XCTUnwrap(cases["rejected"] as? [Any]) {
      XCTAssertNil(decode(CanvasPercent.self, input), "rejects \(input)")
    }
    for item in try XCTUnwrap(cases["positions"] as? [[String: Any]]) {
      let parsed = decode(NodePosition.self, try XCTUnwrap(item["input"]))
      XCTAssertEqual(parsed, decode(NodePosition.self, try XCTUnwrap(item["output"])))
      XCTAssertEqual(PersistedMapMapper.position(item["input"]), parsed, "server rows read the same way")
    }
    for input in try XCTUnwrap(cases["rejectedPositions"] as? [Any]) {
      XCTAssertNil(decode(NodePosition.self, input), "rejects \(input)")
      XCTAssertNil(PersistedMapMapper.position(input), "server rows reject \(input)")
    }
  }

  /// The server enforces these; iOS checks them first so a save is not refused (docs/specs/draft_limits.json).
  func testLimitsAndEnumsMatchTheServer() throws {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../../docs/specs/draft_limits.json").standardizedFileURL
    let shared = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    let limits = try XCTUnwrap(shared["limits"] as? [String: Int])
    XCTAssertEqual(limits, [
      "nodes": DraftLimits.maxNodes, "connections": DraftLimits.maxConnections, "comments": DraftLimits.maxComments,
      "draftJsonBytes": DraftLimits.maxDraftJSONBytes, "titleChars": DraftLimits.theme, "idChars": DraftLimits.idLength,
      "labelChars": DraftLimits.label, "descriptionChars": DraftLimits.description, "iconChars": DraftLimits.icon,
      "subitems": DraftLimits.subitems, "timestampChars": DraftLimits.timestamp,
      "markdownBytes": DraftLimits.markdownBytes, "commentBytes": DraftLimits.commentBytes,
    ])
    let enums = try XCTUnwrap(shared["enums"] as? [String: [String]])
    XCTAssertEqual(enums["nodeType"], NodeType.allCases.map(\.rawValue))
    XCTAssertEqual(enums["tone"], NodeTone.allCases.map(\.rawValue))
    XCTAssertEqual(enums["createdBy"], CreatedBy.allCases.map(\.rawValue))
    XCTAssertEqual(enums["promptAction"], PromptActionId.allCases.map(\.rawValue))
  }

  func testAppAuthoredPositionsArePercentages() {
    XCTAssertEqual(NodePosition.percent(left: 3, top: -7), NodePosition(left: "3%", top: "-7%"))
    XCTAssertEqual(NodePosition.percent(left: -0.0, top: 44.5), NodePosition(left: "0%", top: "44.5%"))
  }

  func testGeometryRoundsLikeJavaScriptAndClampsToBounds() {
    XCTAssertEqual(jsRound(-2.5), -2)
    XCTAssertEqual(jsRound(2.5), 3)
    XCTAssertEqual(pointToPosition(CanvasPoint(x: 9999, y: -9999)), NodePosition.percent(left: 500, top: -300))
    let anchored = NodePosition(right: "10%", bottom: "20%")
    XCTAssertEqual(positionToCanvasPoint(anchored, halfSize: CanvasPoint(x: 5, y: 2)), CanvasPoint(x: 80, y: 76))
    XCTAssertEqual(positionToCanvasPoint(NodePosition()), CanvasPoint(x: 50, y: 50))
  }
}

final class ValidationTests: XCTestCase {
  func testCountsUnicodeScalarsLikeTheServer() {
    var draft = blankDraft(title: "テーマ")
    draft.nodes[0].label = String(repeating: "😀", count: 120)
    XCTAssertNil(validateDraft(draft))
    draft.nodes[0].label = String(repeating: "あ", count: 121)
    XCTAssertEqual(validateDraft(draft), .node("root"))
  }

  func testMarkdownLimitIsBytes() {
    var draft = blankDraft()
    draft.nodes[0].markdownContent = NodeMarkdownContent(body: String(repeating: "あ", count: 6667), updatedAt: "2026-01-01T00:00:00Z")
    XCTAssertEqual(validateDraft(draft), .node("root"))
    draft.nodes[0].markdownContent?.body = String(repeating: "あ", count: 6666)
    XCTAssertNil(validateDraft(draft))
  }

  func testRejectsParentCyclesMissingSelectionAndBadComments() {
    var draft = blankDraft()
    draft.nodes.append(IdeaNode(id: "a", label: "a", position: NodePosition(), parentId: "root", createdBy: .user))
    draft.nodes[0].parentId = "a"
    XCTAssertNotNil(validateDraft(draft))
    draft = blankDraft()
    draft.selectedNodeId = "missing"
    XCTAssertEqual(validateDraft(draft), .selectedNode)
    draft = blankDraft()
    draft.nodeComments = [NodeComment(id: "c", nodeId: "root", body: "  ", commenterLabel: "me", createdAtLabel: "now", scope: "local_note")]
    XCTAssertEqual(validateDraft(draft), .comment("c"))
  }

  func testImportAcceptsExportEnvelopeAndRejectsOtherSchemas() throws {
    let draft = blankDraft(title: "取り込み")
    let data = try encodeIdeaMapExport(draft, exportedAt: "2026-11-07T00:00:00.000Z")
    XCTAssertEqual(try parseIdeaMapImport(data).get(), draft)
    let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(object["schemaVersion"] as? String, "ideamap.export.v1")
    XCTAssertNil((object["app"] as? [String: Any])?["packageVersion"])
    var other = object
    other["schemaVersion"] = "ideamap.export.v2"
    XCTAssertEqual(parseIdeaMapImport(try JSONSerialization.data(withJSONObject: other)), .failure(.unsupportedSchema))
    XCTAssertEqual(parseIdeaMapImport(Data("not json".utf8)), .failure(.notJSON))
  }
}

final class DomainBehaviourTests: XCTestCase {
  func testAutoLayoutCentresThemeAndIsIdempotent() {
    var nodes = [makeRootNode(theme: "中心")]
    for index in 0..<6 {
      nodes.append(IdeaNode(id: "n\(index)", label: "\(index)", position: NodePosition(), parentId: "root", createdBy: .user))
    }
    let first = computeAutoLayout(nodes)
    XCTAssertEqual(first["root"], NodePosition.percent(left: 50, top: jsRound(50 - heightPctOf(nodes[0]) / 2)))
    let lefts = first.values.compactMap { $0.left?.value }
    XCTAssertTrue(lefts.contains(10) && lefts.contains(90), "branches radiate to both sides")
    let relaid = nodes.map { node -> IdeaNode in var copy = node; copy.position = first[node.id]!; return copy }
    XCTAssertEqual(computeAutoLayout(relaid), first)
  }

  func testDepthIsCycleSafe() {
    let nodes = [
      IdeaNode(id: "a", label: "a", position: NodePosition(), parentId: "b", createdBy: .user),
      IdeaNode(id: "b", label: "b", position: NodePosition(), parentId: "a", createdBy: .user),
    ]
    let depths = computeNodeDepths(nodes)
    XCTAssertEqual(depths.count, 2)
    XCTAssertTrue(depths.values.allSatisfy { $0 >= 0 && $0 <= nodes.count }, "terminates with finite depths (web parity covers exact values)")
  }

  func testHypothesisUsesTypedChildren() {
    let nodes = [
      makeRootNode(theme: "FAQ"),
      IdeaNode(id: "c", label: "顧客", type: .customer, position: NodePosition(), parentId: "root", createdBy: .ai, subitems: ["情シス"]),
      IdeaNode(id: "p", label: "課題", type: .problem, position: NodePosition(), parentId: "root", createdBy: .ai, subitems: ["散在"]),
    ]
    let hypothesis = buildHypothesis(selectedNode: nodes[0], nodes: nodes)
    XCTAssertEqual(hypothesis.who, "情シス")
    XCTAssertEqual(hypothesis.problem, "散在")
    XCTAssertEqual(hypothesis.confidence, .low)
    XCTAssertEqual(hypothesis.openQuestions.count, 3)
  }

  func testThemeCatalogLoadsEveryWebTheme() throws {
    let tokens = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../web/design_tokens.json").standardizedFileURL
    let themes = ThemeCatalog.load(tokensJSON: try Data(contentsOf: tokens))
    XCTAssertEqual(themes.map(\.id), ThemeCatalog.order.map(\.id))
    XCTAssertFalse(themes[0].palette.isDark)
    XCTAssertTrue(try XCTUnwrap(themes.first { $0.id == "dark" }).palette.isDark)
    XCTAssertEqual(RGBAColor(css: "rgba(100, 116, 139, 0.28)")?.alpha, 0.28)
    XCTAssertNil(RGBAColor(css: "blue"))
  }

  func testServerURLValidationAllowsHttpOnlyOnLocalNetworks() {
    XCTAssertNoThrow(try ServerSettings.validateBaseURL("http://localhost:8787").get())
    XCTAssertNoThrow(try ServerSettings.validateBaseURL("http://192.168.1.20:8787").get())
    XCTAssertNoThrow(try ServerSettings.validateBaseURL("http://my-mac.local:8787").get())
    XCTAssertNoThrow(try ServerSettings.validateBaseURL("https://mybrain.example.com").get())
    XCTAssertEqual(ServerSettings.validateBaseURL("http://mybrain.example.com"), .failure(.insecureRemote))
    XCTAssertEqual(ServerSettings.validateBaseURL("http://8.8.8.8"), .failure(.insecureRemote))
    XCTAssertEqual(ServerSettings.validateBaseURL("ftp://localhost"), .failure(.unsupportedScheme))
    XCTAssertEqual(ServerSettings.validateBaseURL(" "), .failure(.empty))
    XCTAssertEqual(ServerSettings.validateBaseURL("localhost:8787"), .failure(.malformed))
    // Regression: hostnames that merely start like an IPv6 prefix are not local.
    XCTAssertEqual(ServerSettings.validateBaseURL("http://fdexample.com"), .failure(.insecureRemote))
    XCTAssertEqual(ServerSettings.validateBaseURL("http://fe80.example.com"), .failure(.insecureRemote))
    XCTAssertEqual(ServerSettings.validateBaseURL("http://10.0.0.1.example.com"), .failure(.insecureRemote))
    XCTAssertEqual(ServerSettings.validateBaseURL("http://172.32.0.1"), .failure(.insecureRemote))
    XCTAssertNoThrow(try ServerSettings.validateBaseURL("http://[::1]:8787").get())
    XCTAssertNoThrow(try ServerSettings.validateBaseURL("http://[fd12:3456::1]:8787").get())
    XCTAssertNoThrow(try ServerSettings.validateBaseURL("http://172.16.5.4:8787").get())
  }
}

final class MarkdownBlocksTests: XCTestCase {
  func testParsesTheSubsetThePanelPreviews() {
    let body = """
    # 見出し
    本文1
    本文2

    - 箇条
      - 入れ子
    - [x] 完了
    1. 番号
    > 引用
    > 続き
    | A | B |
    | --- | :-: |
    | 1 | 2 |
    ```swift
    <script>alert(1)</script>
    ```
    ![図](https://example.com/a.png)
    ---
    """
    XCTAssertEqual(MarkdownBlocks.parse(body), [
      .heading(level: 1, text: "見出し"),
      .paragraph("本文1\n本文2"),
      .bullet(text: "箇条", depth: 0),
      .bullet(text: "入れ子", depth: 1),
      .task(checked: true, text: "完了", depth: 0),
      .ordered(number: 1, text: "番号", depth: 0),
      .quote("引用\n続き"),
      .table(header: ["A", "B"], rows: [["1", "2"]]),
      .code(language: "swift", text: "<script>alert(1)</script>"),
      .image(alt: "図"),
      .rule,
    ])
    XCTAssertEqual(MarkdownBlocks.parse(""), [])
  }

  func testOnlySafeLinkSchemesAreAllowed() {
    XCTAssertTrue(MarkdownBlocks.isAllowedLink(URL(string: "https://example.com")!))
    XCTAssertTrue(MarkdownBlocks.isAllowedLink(URL(string: "mailto:a@example.com")!))
    XCTAssertFalse(MarkdownBlocks.isAllowedLink(URL(string: "javascript:alert(1)")!))
    XCTAssertFalse(MarkdownBlocks.isAllowedLink(URL(string: "file:///etc/passwd")!))
  }
}

final class CanvasMetricsTests: XCTestCase {
  func testCardHeightFollowsTheLayoutModelAndAnchorsResolve() {
    var node = IdeaNode(id: "n", label: "n", position: .percent(left: 10, top: 20), createdBy: .user, subitems: ["a", "b"])
    XCTAssertEqual(CanvasMetrics.cardHeight(for: node), 56 + 40, accuracy: 0.0001)
    XCTAssertEqual(CanvasMetrics.contentFrame(for: node), ScreenRect(x: 100, y: 140, width: 168, height: 96))
    node.position = NodePosition(right: "10%", bottom: "10%")
    let frame = CanvasMetrics.contentFrame(for: node)
    XCTAssertEqual(frame.maxX, 900, accuracy: 0.0001, "right: 10% puts the card's right edge at 90%")
    XCTAssertEqual(frame.maxY, 630, accuracy: 0.0001)
  }

  func testDragPositionsRoundTripThroughTheFrame() {
    let node = IdeaNode(id: "n", label: "n", position: .percent(left: 0, top: 0), createdBy: .user)
    let snapped = CanvasMetrics.position(forContentOrigin: ScreenPoint(x: 123, y: 456), snap: true)
    XCTAssertEqual(snapped, .percent(left: 12, top: 65))
    let live = CanvasMetrics.position(forContentOrigin: ScreenPoint(x: 123, y: 456), snap: false)
    XCTAssertEqual(live, .percent(left: 12.3, top: 65.1))
    var moved = node
    moved.position = snapped
    XCTAssertEqual(CanvasMetrics.contentFrame(for: moved).x, 120)
  }

  func testFitNeverMagnifiesPastOneAndCentresContent() {
    let nodes = [IdeaNode(id: "a", label: "a", position: .percent(left: 0, top: 0), createdBy: .user)]
    let fit = CanvasMetrics.fit(nodes, in: 400, 800)
    XCTAssertEqual(fit.zoom, 1)
    let frame = CanvasMetrics.contentFrame(for: nodes[0])
    XCTAssertEqual(fit.toScreen(ScreenPoint(x: frame.midX, y: frame.midY)), ScreenPoint(x: 200, y: 400))
    let wide = nodes + [IdeaNode(id: "b", label: "b", position: .percent(left: 400, top: 0), createdBy: .user)]
    XCTAssertLessThan(CanvasMetrics.fit(wide, in: 390, 700).zoom, 0.25 + 0.0001)
  }

  func testZoomKeepsTheAnchorFixed() {
    let viewport = CanvasViewport(offsetX: 30, offsetY: -20, zoom: 1)
    let anchor = ScreenPoint(x: 200, y: 300)
    let zoomed = viewport.zoomed(by: 2, around: anchor)
    XCTAssertEqual(zoomed.zoom, 2)
    XCTAssertEqual(zoomed.toScreen(viewport.toContent(anchor)), anchor)
    XCTAssertEqual(viewport.zoomed(by: 100, around: anchor).zoom, ViewportLimits.maxZoom)
  }
}
