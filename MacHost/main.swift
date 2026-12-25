import Darwin
import Foundation
import VaultKit

// Chrome/Arc Native Messaging executable: bridges persistent 4-byte length-prefixed
// stdin/stdout to Prefill.app over chrome-v2.sock, auto-launching the app if closed.
let socketPath = UnixSocketPaths.chromeSocketURL.path(percentEncoded: false)
let enclosingApp = UnixSocketClient.enclosingApp(of: URL(filePath: CommandLine.arguments[0]))

while let reqData = RelayFraming.readFrame(from: STDIN_FILENO) {
    let reply = switch UnixSocketClient.send(reqData, to: socketPath, launching: enclosingApp) {
    case .data(let data): data
    case .offline: Data(#"{"type":"error","code":"app_offline","message":"Open Prefill on your Mac"}"#.utf8)
    case .timedOut: Data(#"{"type":"error","code":"timeout","message":"Prefill took too long to answer"}"#.utf8)
    }
    if !RelayFraming.writeFrame(reply, to: STDOUT_FILENO) { exit(1) }
}
