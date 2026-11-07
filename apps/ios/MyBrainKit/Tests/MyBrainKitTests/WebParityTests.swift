import Foundation
import XCTest
@testable import MyBrainKit

// Asserts the Swift ports against output generated from the web app's TypeScript implementation
// (apps/ios/scripts/parity/generate_web_parity.test.ts → Fixtures/web_parity.json).

func fixtureURL(_ name: String) -> URL {
  URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures").appendingPathComponent(name)
}

func fixtureData(_ name: String) throws -> Data { try Data(contentsOf: fixtureURL(name)) }

final class WebParityTests: XCTestCase {
  private var parity: [String: Any] = [:]

  override func setUpWithError() throws {
    parity = try XCTUnwrap(JSONSerialization.jsonObject(with: fixtureData("web_parity.json")) as? [String: Any])
  }

  private func decode<T: Decodable>(_ type: T.Type, _ value: Any) throws -> T {
    try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: value))
  }

  private func positions(_ value: Any?) throws -> [String: NodePosition] {
    try decode([String: NodePosition].self, XCTUnwrap(value))
  }

  private func caseData(_ name: String) throws -> (draft: LocalIdeaMapDraft, raw: [String: Any]) {
    let raw = try XCTUnwrap(parity[name] as? [String: Any])
    return (try decode(LocalIdeaMapDraft.self, XCTUnwrap(raw["draft"])), raw)
  }

  func testAutoLayoutMatchesWebForEveryCase() throws {
    for name in ["seed", "tree", "cycle"] {
      let (draft, raw) = try caseData(name)
      XCTAssertEqual(computeAutoLayout(draft.nodes), try positions(raw["layout"]), "layout \(name)")
      XCTAssertEqual(computeAutoLayout(draft.nodes, options: AutoLayoutOptions(showDetails: false)),
                     try positions(raw["layoutCompact"]), "compact layout \(name)")
    }
  }

  func testChildSlotMatchesWeb() throws {
    for name in ["seed", "tree", "cycle"] {
      let (draft, raw) = try caseData(name)
      let expected = try positions(raw["childSlots"])
      for node in draft.nodes {
        XCTAssertEqual(childSlotPosition(draft.nodes, parent: node), expected[node.id], "\(name)/\(node.id)")
      }
    }
  }

  func testMarkersAndDepthsMatchWeb() throws {
    for name in ["seed", "tree", "cycle"] {
      let (draft, raw) = try caseData(name)
      let markers = try XCTUnwrap(raw["markers"] as? [String: [String: String]])
      let depths = try XCTUnwrap(raw["depths"] as? [String: Int])
      let swiftDepths = computeNodeDepths(draft.nodes)
      for node in draft.nodes {
        let marker = deriveNodeDisplayMarker(node)
        XCTAssertEqual(marker.label, markers[node.id]?["label"], "\(name)/\(node.id) label")
        XCTAssertEqual(marker.icon, markers[node.id]?["icon"], "\(name)/\(node.id) icon")
        XCTAssertEqual(marker.source.rawValue, markers[node.id]?["source"], "\(name)/\(node.id) source")
        XCTAssertEqual(swiftDepths[node.id], depths[node.id], "\(name)/\(node.id) depth")
      }
    }
  }

  func testMarkdownExportMatchesWeb() throws {
    for name in ["seed", "tree", "cycle"] {
      let (draft, raw) = try caseData(name)
      XCTAssertEqual(buildExportMarkdown(draft), raw["markdown"] as? String, "markdown \(name)")
    }
  }

  func testDraftValidationMatchesWeb() throws {
    for name in ["seed", "tree", "cycle"] {
      let (draft, raw) = try caseData(name)
      XCTAssertEqual(isValidDraft(draft), raw["valid"] as? Bool, "valid \(name)")
    }
    let invalid = try XCTUnwrap(parity["invalid"] as? [String: [String: Any]])
    XCTAssertFalse(invalid.isEmpty)
    for (name, item) in invalid {
      let data = try JSONSerialization.data(withJSONObject: XCTUnwrap(item["draft"]))
      let accepted: Bool
      if case .success = parseIdeaMapImport(data) { accepted = true } else { accepted = false }
      XCTAssertEqual(accepted, item["valid"] as? Bool, "import validation \(name)")
    }
  }

  func testMarkdownPlainTextMatchesWeb() throws {
    let cases = try XCTUnwrap(parity["plainText"] as? [[String: Any]])
    for item in cases {
      XCTAssertEqual(markdownPlainText(try XCTUnwrap(item["body"] as? String)), item["lines"] as? [String])
    }
  }

  /// The real server's document (captured from apps/server-rs) maps to exactly the draft the web maps it to.
  func testServerDocumentMappingMatchesWeb() throws {
    let mapping = try XCTUnwrap(parity["serverDocumentMapping"] as? [String: Any])
    let expected = try decode(LocalIdeaMapDraft.self, XCTUnwrap(mapping["draft"]))
    let document = try JSONSerialization.jsonObject(with: fixtureData("server_document.json"))
    let loaded = try XCTUnwrap(PersistedMapMapper.loadedMap(document))
    XCTAssertEqual(loaded.draft, expected)
    let remote = try XCTUnwrap(mapping["remote"] as? [String: Any])
    XCTAssertEqual(loaded.remote.mapId, remote["mapId"] as? String)
    XCTAssertEqual(loaded.remote.revision, remote["revision"] as? Int)
    XCTAssertEqual(loaded.updatedAt, mapping["updatedAt"] as? String)
  }
}
