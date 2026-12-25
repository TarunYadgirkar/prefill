import Foundation

public enum VaultStoreError: LocalizedError {
    // The bytes can't be read, which may pass, or they aren't in a form this build knows.
    case unreadable(String), undecodable(String)
    case notPDF

    public var errorDescription: String? {
        switch self {
        case .unreadable(let file), .undecodable(let file): "Prefill can't read \(file), so nothing was changed."
        case .notPDF: "That file isn't a PDF."
        }
    }
}

// The app and the Safari extension each have their own VaultStore over the same files, so an actor alone
// can't keep one load-change-save from overwriting another.
struct VaultFileLock: ~Copyable {
    private let descriptor: Int32

    init(_ url: URL) throws {
        let path = url.path(percentEncoded: false)
        while true {
            let opened = open(path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
            guard opened >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
            while flock(opened, LOCK_EX) != 0 {
                guard errno == EINTR else {
                    let code = POSIXErrorCode(rawValue: errno) ?? .EIO
                    close(opened)
                    throw POSIXError(code)
                }
            }
            // Delete All removes the lock file; a lock on the removed file would guard nothing.
            var held = stat(), current = stat()
            if fstat(opened, &held) == 0, stat(path, &current) == 0, held.st_ino == current.st_ino {
                descriptor = opened
                return
            }
            close(opened)
        }
    }

    deinit { close(descriptor) }
}
