import Foundation
import Testing

@Suite("App configuration")
struct AppInfoTests {
    @Test("iCloud can wake the iPhone app when an answer changes on another device")
    func backgroundSync() throws {
        let repo = (1...5).reduce(URL(filePath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let plist = try PropertyListSerialization.propertyList(from: Data(contentsOf: repo.appending(path: "Config/AppInfo.plist")), format: nil)
        #expect(((plist as? [String: Any])?["UIBackgroundModes"] as? [String])?.contains("remote-notification") == true)
    }
}
