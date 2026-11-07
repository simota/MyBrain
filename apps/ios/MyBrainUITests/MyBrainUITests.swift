import XCTest

/// End-to-end P0 flow on the simulator: create a canvas, enter a theme, add a child node, return to
/// the library, and confirm the canvas persisted across a relaunch. Runs offline (see AppModel.isUITest).
final class MyBrainUITests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  @MainActor
  private func launch(reset: Bool) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-MyBrainUITests"] + (reset ? ["-MyBrainUITestsReset"] : [])
    app.launch()
    return app
  }

  @MainActor
  func testCreateCanvasAddNodeAndPersist() {
    var app = launch(reset: true)
    XCTAssertTrue(app.staticTexts["まだ思考キャンバスはありません"].waitForExistence(timeout: 5))

    app.buttons["createCanvas"].tap()
    let themeField = app.textFields["themeField"]
    XCTAssertTrue(themeField.waitForExistence(timeout: 5))
    themeField.tap()
    themeField.typeText("UIテストの思考実験")
    app.buttons["startTheme"].tap()

    app.buttons["addChild"].tap()
    let nodeField = app.alerts.textFields.firstMatch
    XCTAssertTrue(nodeField.waitForExistence(timeout: 5))
    nodeField.tap()
    nodeField.typeText("顧客の課題")
    app.alerts.buttons["追加"].tap()
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "顧客の課題")).firstMatch.waitForExistence(timeout: 5))

    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "UIテストの思考実験")).firstMatch.waitForExistence(timeout: 5))

    app.terminate()
    app = launch(reset: false)
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "UIテストの思考実験")).firstMatch.waitForExistence(timeout: 5),
                  "the canvas is persisted on device")
  }

  @MainActor
  func testCancellingANewCanvasLeavesTheLibraryEmpty() {
    let app = launch(reset: true)
    app.buttons["createCanvas"].tap()
    XCTAssertTrue(app.textFields["themeField"].waitForExistence(timeout: 5))
    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(app.staticTexts["まだ思考キャンバスはありません"].waitForExistence(timeout: 5))
  }
}
