import Foundation
import SafariServices
import VaultKit

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    private let dispatcher: BridgeDispatcher

    override init() {
        let appGroup = (Bundle.main.object(forInfoDictionaryKey: "PrefillAppGroup") as? String)
            ?? "group.com.tarunyadgirkar.prefill.dev"
        let keyboardGroup = (Bundle.main.object(forInfoDictionaryKey: "PrefillKeyboardGroup") as? String)
            ?? "group.com.tarunyadgirkar.prefill.dev.keyboard"
        let store = VaultStore.shared(
            appGroup: appGroup,
            keyboardGroup: keyboardGroup
        )
        self.dispatcher = BridgeDispatcher(store: store)
        super.init()
    }

    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let rawMessage = item?.userInfo?[SFExtensionMessageKey]
        let reqData: Data? = {
            guard let rawMessage, JSONSerialization.isValidJSONObject(rawMessage) else { return nil }
            return try? JSONSerialization.data(withJSONObject: rawMessage)
        }()
        let dispatcher = self.dispatcher
        nonisolated(unsafe) let ctx = context

        Task {
            let outData: Data
            if let reqData, let req = try? JSONDecoder().decode(BridgeRequest.self, from: reqData) {
                let res = await dispatcher.handle(req)
                outData = (try? JSONEncoder().encode(res))
                    ?? Data(#"{"type":"error","code":"encode","message":"Encode failed"}"#.utf8)
            } else {
                outData = Data(#"{"type":"error","code":"bad_json","message":"Invalid extension message"}"#.utf8)
            }
            let obj = (try? JSONSerialization.jsonObject(with: outData) as? [String: Any])
                ?? ["type": "error", "code": "decode", "message": "Response decode failed"]
            let response = NSExtensionItem()
            response.userInfo = [SFExtensionMessageKey: obj]
            ctx.completeRequest(returningItems: [response])
        }
    }
}
