import Foundation
import SafariServices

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
                if let out = UnixSocketClient.send(reqData, to: socketPath),
                   let obj = try? JSONSerialization.jsonObject(with: out) as? [String: Any] {
                    reply = obj
                } else {
                    reply = ["type": "error", "code": "app_offline", "message": "Open Prefill in your menu bar"]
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
