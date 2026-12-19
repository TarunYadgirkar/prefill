import Foundation

struct BrowserHostInfo: Identifiable, Sendable {
    let name: String
    let folder: String
    var installed: Bool = false
    var configured: Bool = false
    var id: String { name }
}

enum HostInstaller {
    static let hostName = "com.tarunyadgirkar.prefill"
    static let extensionID = "hnmpfjdamkhpfibdjpmdopohkcpfbfej"
    static let hostExecutable = "prefill-host"

    static let browsers = [
        BrowserHostInfo(name: "Chrome", folder: "Google/Chrome"),
        BrowserHostInfo(name: "Arc", folder: "Arc/User Data"),
        BrowserHostInfo(name: "Dia", folder: "Dia/User Data"),
        BrowserHostInfo(name: "Brave", folder: "BraveSoftware/Brave-Browser"),
        BrowserHostInfo(name: "Edge", folder: "Microsoft Edge"),
        BrowserHostInfo(name: "Chromium", folder: "Chromium")
    ]

    static func installAll(bundle: Bundle = .main) -> [BrowserHostInfo] {
        let hostPath = bundle.bundleURL
            .appending(path: "Contents/MacOS/\(hostExecutable)")
            .path(percentEncoded: false)
        let support = URL.applicationSupportDirectory
        let manifest: [String: Any] = [
            "name": hostName,
            "description": "Prefill",
            "path": hostPath,
            "type": "stdio",
            "allowed_origins": ["chrome-extension://\(extensionID)/"]
        ]
        guard let data = try? JSONSerialization.data(
            withJSONObject: manifest,
            options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        ) else {
            return browsers
        }

        return browsers.map { b in
            var copy = b
            let dir = support.appending(path: b.folder, directoryHint: .isDirectory)
            guard FileManager.default.fileExists(atPath: dir.path(percentEncoded: false)) else { return copy }
            copy.installed = true
            let hostsDir = dir.appending(path: "NativeMessagingHosts", directoryHint: .isDirectory)
            let file = hostsDir.appending(path: "\(hostName).json")
            do {
                try FileManager.default.createDirectory(at: hostsDir, withIntermediateDirectories: true)
                if (try? Data(contentsOf: file)) != data {
                    try data.write(to: file, options: .atomic)
                }
                copy.configured = true
            } catch {
                copy.configured = false
            }
            return copy
        }
    }
}
