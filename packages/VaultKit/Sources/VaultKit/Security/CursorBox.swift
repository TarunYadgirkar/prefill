import Observation

/// What the keyboard knows of the box the cursor is in. Safari often moves the cursor to another box without telling the
/// keyboard, so it asks before it types, and every second while it is locked.
@MainActor
@Observable
public final class CursorBox {
    public private(set) var isSecret = false
    @ObservationIgnored private let ask: @MainActor () -> Bool
    @ObservationIgnored private var isAnswered = false
    @ObservationIgnored private var isBusy = false

    /// `ask` makes iOS report the box again. It returns false if it can't.
    public init(ask: @escaping @MainActor () -> Bool) {
        self.ask = ask
    }

    public func report(isSecure: Bool, contentType: String?) {
        isSecret = SecretGuard.isSecretBox(isSecure: isSecure, contentType: contentType)
        isAnswered = true
    }

    /// False in a password or code box, and for a second tap while the first one still waits for iOS.
    public func mayType() async -> Bool {
        guard !isBusy else { return false }
        isBusy = true
        defer { isBusy = false }
        isAnswered = !ask()
        for _ in 0..<25 where !isAnswered { try? await Task.sleep(for: .milliseconds(10)) }
        return !isSecret
    }

    public func watchWhileSecret() async {
        while isSecret {
            guard (try? await Task.sleep(for: .seconds(1))) != nil else { return }
            _ = ask()
        }
    }
}
