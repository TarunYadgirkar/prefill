// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable cyclomatic_complexity function_body_length
#if os(macOS)
import AppKit
import Darwin
import Foundation

nonisolated public enum RelayFraming {
    public static let maxPayloadBytes = 8 * 1024 * 1024

    public static func readFrame(from fd: Int32) -> Data? {
        var lenBytes = [UInt8](repeating: 0, count: 4)
        guard readExact(fd: fd, buffer: &lenBytes, count: 4) else { return nil }
        let length = Int(UInt32(lenBytes[0]) | (UInt32(lenBytes[1]) << 8) | (UInt32(lenBytes[2]) << 16) | (UInt32(lenBytes[3]) << 24))
        guard length > 0, length <= maxPayloadBytes else { return nil }
        var body = [UInt8](repeating: 0, count: length)
        guard readExact(fd: fd, buffer: &body, count: length) else { return nil }
        return Data(body)
    }

    public static func writeFrame(_ data: Data, to fd: Int32) -> Bool {
        guard data.count <= maxPayloadBytes else { return false }
        var len = UInt32(data.count).littleEndian
        let header = withUnsafeBytes(of: &len) { Data($0) }
        return writeAll(fd: fd, data: header) && writeAll(fd: fd, data: data)
    }

    private static func readExact(fd: Int32, buffer: inout [UInt8], count: Int) -> Bool {
        var offset = 0
        while offset < count {
            let n = buffer.withUnsafeMutableBytes { ptr in
                Darwin.read(fd, ptr.baseAddress!.advanced(by: offset), count - offset)
            }
            if n <= 0 { return false }
            offset += n
        }
        return true
    }

    private static func writeAll(fd: Int32, data: Data) -> Bool {
        var offset = 0
        while offset < data.count {
            let n = data.withUnsafeBytes { ptr in
                Darwin.write(fd, ptr.baseAddress!.advanced(by: offset), data.count - offset)
            }
            if n <= 0 { return false }
            offset += n
        }
        return true
    }
}

nonisolated public enum UnixSocketPaths {
    public static let macAppGroup = "5AKJYZ7USP.prefill"

    public static var appSupportDirectory: URL {
        URL.applicationSupportDirectory.appending(path: "PrefillV2", directoryHint: .isDirectory)
    }

    public static var chromeSocketURL: URL {
        appSupportDirectory.appending(path: "chrome-v2.sock")
    }

    public static var safariSocketURL: URL {
        let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: macAppGroup)
            ?? appSupportDirectory
        return base.appending(path: "safari-v2.sock")
    }

    public static func configureSocket(_ fd: Int32, timeoutSeconds: Int = 5) {
        var noSigPipe: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))
        var tv = timeval(tv_sec: timeoutSeconds, tv_usec: 0)
        let tvSize = socklen_t(MemoryLayout<timeval>.size)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, tvSize)
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, tvSize)
    }
}

nonisolated public enum UnixSocketClient {
    public enum Reply {
        case data(Data), offline
        // The app got the request and may still act on it, so it must not be sent again.
        case timedOut
    }

    private struct RequestKind: Decodable { let type: String }
    // The on-device model answers questions one after another.
    private static let questionsTimeoutSeconds = 60
    private static let launchWait: TimeInterval = 5
    private static let retryInterval: useconds_t = 100_000

    public static func enclosingApp(of executable: URL) -> URL? {
        var url = executable.resolvingSymlinksInPath()
        while url.path != "/" {
            if url.pathExtension == "app" { return url }
            url = url.deletingLastPathComponent()
        }
        return nil
    }

    public static func send(_ payload: Data, to socketPath: String, launching appURL: URL? = nil) -> Reply {
        guard let fd = connectLaunchingIfNeeded(socketPath, appURL: appURL) else { return .offline }
        defer { Darwin.close(fd) }
        if (try? JSONDecoder().decode(RequestKind.self, from: payload))?.type == "resolveQuestions" {
            UnixSocketPaths.configureSocket(fd, timeoutSeconds: questionsTimeoutSeconds)
        }
        guard RelayFraming.writeFrame(payload, to: fd) else { return .offline }
        errno = 0
        if let reply = RelayFraming.readFrame(from: fd) { return .data(reply) }
        return errno == EAGAIN ? .timedOut : .offline
    }

    static func connect(_ socketPath: String, isTrusted: (audit_token_t) -> Bool = { CodeIdentity.isSignedByTeam(auditToken: $0) }) -> Int32? {
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return nil }
        UnixSocketPaths.configureSocket(fd)

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bytes = socketPath.utf8CString
        guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else {
            Darwin.close(fd)
            return nil
        }
        withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
            ptr.withMemoryRebound(to: CChar.self, capacity: bytes.count) { dst in
                for i in 0..<bytes.count { dst[i] = bytes[i] }
            }
        }
        let len = socklen_t(MemoryLayout<sockaddr_un>.size)
        let connected = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.connect(fd, sa, len)
            }
        }
        guard connected == 0 else {
            Darwin.close(fd)
            return nil
        }
        var auditToken = audit_token_t()
        var tokenLen = socklen_t(MemoryLayout<audit_token_t>.size)
        let gotToken = getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &auditToken, &tokenLen)
        guard gotToken == 0,
              tokenLen == socklen_t(MemoryLayout<audit_token_t>.size),
              isTrusted(auditToken) else {
            Darwin.close(fd)
            return nil
        }
        return fd
    }

    private static func launch(_ appURL: URL) {
        let config = NSWorkspace.OpenConfiguration()
        config.activates = false
        config.addsToRecentItems = false
        let done = DispatchSemaphore(value: 0)
        NSWorkspace.shared.openApplication(at: appURL, configuration: config) { _, _ in
            done.signal()
        }
        _ = done.wait(timeout: .now() + launchWait)
    }

    private static func connectLaunchingIfNeeded(_ socketPath: String, appURL: URL?) -> Int32? {
        if let fd = connect(socketPath) { return fd }
        guard let appURL else { return nil }
        launch(appURL)
        let deadline = Date().addingTimeInterval(launchWait)
        while Date() < deadline {
            if let fd = connect(socketPath) { return fd }
            usleep(retryInterval)
        }
        return nil
    }
}

nonisolated public final class UnixSocketServer: @unchecked Sendable {
    private let socketPath: String
    private let handler: @Sendable (Data) async -> Data
    private let isTrusted: @Sendable (audit_token_t) -> Bool
    private var serverFD: Int32 = -1
    private var running = false
    private var retry: DispatchWorkItem?

    public convenience init(socketPath: String, handler: @escaping @Sendable (Data) async -> Data) {
        self.init(socketPath: socketPath, handler: handler, isTrusted: { CodeIdentity.isSignedByTeam(auditToken: $0) })
    }

    // Tests pass their own check: a test process is not signed by the team.
    init(
        socketPath: String,
        handler: @escaping @Sendable (Data) async -> Data,
        isTrusted: @escaping @Sendable (audit_token_t) -> Bool
    ) {
        self.socketPath = socketPath
        self.handler = handler
        self.isTrusted = isTrusted
    }

    public func start() {
        guard !running else { return }
        let path = socketPath
        // Another copy of Prefill answers here. Taking its path would cut off the browsers, so wait until it is gone.
        if let other = UnixSocketClient.connect(path, isTrusted: isTrusted) {
            Darwin.close(other)
            let again = DispatchWorkItem { [weak self] in self?.start() }
            retry = again
            DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: again)
            return
        }
        running = true
        let dir = URL(fileURLWithPath: path).deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        unlink(path)

        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bytes = path.utf8CString
        guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { return }
        withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
            ptr.withMemoryRebound(to: CChar.self, capacity: bytes.count) { dst in
                for i in 0..<bytes.count { dst[i] = bytes[i] }
            }
        }
        let len = socklen_t(MemoryLayout<sockaddr_un>.size)
        let prevMask = umask(0o077)
        let bound = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.bind(fd, sa, len)
            }
        }
        _ = umask(prevMask)
        guard bound == 0, Darwin.listen(fd, 16) == 0 else {
            Darwin.close(fd)
            return
        }
        serverFD = fd
        chmod(path, 0o600)

        let (handleFn, isTrusted) = (handler, isTrusted)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            while let self, self.running {
                let clientFD = Darwin.accept(fd, nil, nil)
                if clientFD < 0 { continue }
                UnixSocketPaths.configureSocket(clientFD)
                var auditToken = audit_token_t()
                var tokenLen = socklen_t(MemoryLayout<audit_token_t>.size)
                let gotToken = getsockopt(clientFD, SOL_LOCAL, LOCAL_PEERTOKEN, &auditToken, &tokenLen)
                guard gotToken == 0,
                      tokenLen == socklen_t(MemoryLayout<audit_token_t>.size),
                      isTrusted(auditToken) else {
                    Darwin.close(clientFD)
                    continue
                }
                Task {
                    defer { Darwin.close(clientFD) }
                    guard let reqData = RelayFraming.readFrame(from: clientFD) else { return }
                    let resData = await handleFn(reqData)
                    _ = RelayFraming.writeFrame(resData, to: clientFD)
                }
            }
        }
    }

    public func stop() {
        retry?.cancel()
        running = false
        guard serverFD >= 0 else { return }
        Darwin.close(serverFD)
        serverFD = -1
        unlink(socketPath)
    }
}
#endif
