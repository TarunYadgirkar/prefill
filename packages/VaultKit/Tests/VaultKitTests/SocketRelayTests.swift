#if os(macOS)
import Foundation
import Testing
@testable import VaultKit

@Suite("The socket Chrome and Safari reach the Mac app through")
struct SocketRelayTests {
    // A socket path holds at most 103 characters, so the name is short.
    private let path = FileManager.default.temporaryDirectory
        .appending(path: "pf-\(UUID().uuidString.prefix(8)).sock").path(percentEncoded: false)

    private func server(_ name: String) -> UnixSocketServer {
        UnixSocketServer(socketPath: path, handler: { _ in Data(name.utf8) }, isTrusted: { _ in true })
    }

    // Who answers at the path. The call blocks, so it stays off the threads the server's own tasks need.
    private func answer() async -> String? {
        await withCheckedContinuation { done in
            DispatchQueue.global().async { [path] in
                guard let fd = UnixSocketClient.connect(path, isTrusted: { _ in true }) else { return done.resume(returning: nil) }
                defer { Darwin.close(fd) }
                let reply = RelayFraming.writeFrame(Data("hi".utf8), to: fd) ? RelayFraming.readFrame(from: fd) : nil
                done.resume(returning: reply.flatMap { String(bytes: $0, encoding: .utf8) })
            }
        }
    }

    @Test("Opening and closing a second copy leaves the browsers connected to the first")
    func secondCopy() async {
        let (first, second) = (server("first"), server("second"))
        first.start()
        #expect(await answer() == "first")
        second.start()
        #expect(await answer() == "first")
        second.stop()
        #expect(await answer() == "first")
        first.stop()
        #expect(!FileManager.default.fileExists(atPath: path))
    }

    @Test("A second copy takes over once the first is gone, as when an update starts before the old copy has quit")
    func takeover() async throws {
        let (first, second) = (server("first"), server("second"))
        first.start()
        second.start()
        first.stop()
        for _ in 0..<100 where await answer() == nil { try await Task.sleep(for: .milliseconds(50)) }
        #expect(await answer() == "second")
        second.stop()
    }

    @Test("A file left by a crash does not keep the app from starting")
    func leftoverFile() async {
        #expect(FileManager.default.createFile(atPath: path, contents: nil))
        let server = server("new")
        server.start()
        #expect(await answer() == "new")
        server.stop()
    }

    @Test("Someone the team did not sign gets no answer, and cannot hold the path")
    func strangers() async {
        let stranger = server("stranger")
        stranger.start()
        let real = UnixSocketServer(socketPath: path, handler: { _ in Data("real".utf8) }, isTrusted: { _ in false })
        real.start()
        #expect(await answer() == nil)
        real.stop()
        #expect(!FileManager.default.fileExists(atPath: path))
        stranger.stop()
    }

    @Test("Safari's extension and Chrome's helper both find the app they are part of")
    func enclosingApp() {
        let app = URL(filePath: "/Applications/Prefill.app", directoryHint: .isDirectory)
        for part in ["Contents/PlugIns/PrefillSafariMac.appex", "Contents/MacOS/prefill-host"] {
            #expect(UnixSocketClient.enclosingApp(of: app.appending(path: part))?.path == app.path)
        }
        #expect(UnixSocketClient.enclosingApp(of: URL(filePath: "/usr/local/bin/prefill-host")) == nil)
    }
}
#endif
