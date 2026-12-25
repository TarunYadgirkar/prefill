import Foundation
import SafariServices
import VaultKit

final class MacSafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let rawMessage = item?.userInfo?[SFExtensionMessageKey]
        let reqData: Data? = {
            guard let rawMessage, JSONSerialization.isValidJSONObject(rawMessage) else { return nil }
            return try? JSONSerialization.data(withJSONObject: rawMessage)
        }()

        nonisolated(unsafe) let ctx = context

        Task {
            let reply: [String: Any]
            if let reqData {
                let socketPath = UnixSocketPaths.safariSocketURL.path(percentEncoded: false)
                let offline = ["type": "error", "code": "app_offline", "message": "Open Prefill in your menu bar"]
                let app = UnixSocketClient.enclosingApp(of: Bundle.main.bundleURL)
                switch UnixSocketClient.send(reqData, to: socketPath, launching: app) {
                case .data(let out): reply = (try? JSONSerialization.jsonObject(with: out) as? [String: Any]) ?? offline
                case .offline: reply = offline
                case .timedOut: reply = ["type": "error", "code": "timeout", "message": "Prefill took too long to answer"]
                }
            } else {
                reply = ["type": "error", "code": "bad_json", "message": "Invalid Safari message"]
            }
            let response = NSExtensionItem()
            response.userInfo = [SFExtensionMessageKey: reply]
            ctx.completeRequest(returningItems: [response])
        }
    }
}
