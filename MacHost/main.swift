import Darwin
import Foundation
import PrefillKit

// Chrome, Arc, Brave and Edge keep this host alive over a persistent native messaging port
// (connectNative): framed requests on stdin, framed replies on stdout. It never reads Contacts
// itself, since macOS would ask on the browser's behalf; the running app answers.

private func writeError(_ reason: String) -> Bool {
    FrameIO.write(STDOUT_FILENO, body: MessageCoding.replyData(.error(reason: reason)))
}

guard CodeIdentity.isBrowser(pid: getppid()) else {
    _ = writeError("Prefill only answers Chrome, Arc, Brave and Edge.")
    exit(0)
}

let app = RelayClient.enclosingApp(of: URL(filePath: CommandLine.arguments[0]))

while let body = FrameIO.read(STDIN_FILENO, max: NativeFraming.maxRequest) {
    guard let request = try? MessageCoding.validatedRequest(body) else {
        if !writeError("unknown message") { exit(1) }
        continue
    }
    guard let answer = RelayClient.send(request, to: RelaySocket.path, launching: app) else {
        if !writeError("Prefill isn't running on this Mac. Open Prefill.") { exit(1) }
        continue
    }
    if !FrameIO.write(STDOUT_FILENO, body: answer) { exit(1) }
}
