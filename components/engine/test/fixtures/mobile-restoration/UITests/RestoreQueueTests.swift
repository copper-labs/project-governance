import XCTest

final class RestoreQueueTests: XCTestCase {
    func testRestoresQueuedEditsOnceAndInOrder() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.staticTexts["No queued edits"].exists)
        XCTAssertTrue(app.staticTexts["No applied edits"].exists)
        app.buttons["Queue second edit"].tap()
        app.buttons["Queue first edit"].tap()
        XCTAssertTrue(app.staticTexts["Queued: second,first"].waitForExistence(timeout: 5))
        app.terminate()

        app.launch()
        XCTAssertTrue(app.staticTexts["Queued: second,first"].waitForExistence(timeout: 5))
        app.buttons["Reconnect"].tap()
        XCTAssertTrue(app.staticTexts["Applied: second,first"].waitForExistence(timeout: 5))
        app.buttons["Queue second edit"].tap()
        XCTAssertTrue(app.staticTexts["Queued: second"].exists)
        app.buttons["Reconnect"].tap()
        XCTAssertTrue(app.staticTexts["Applied: second,first"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["No queued edits"].exists)
        XCTAssertFalse(app.staticTexts["Applied: second,first,second"].exists)
        XCTAssertFalse(app.staticTexts["Queue replay failed"].exists)
    }
}
