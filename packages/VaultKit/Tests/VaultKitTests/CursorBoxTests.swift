import Testing
@testable import VaultKit

// Moves the cursor without telling the keyboard, as Safari does, and names the box only when asked.
@MainActor
private final class QuietPhone {
    var type: String?
    var canAsk = true
    var answers = true
    private(set) var questions = 0
    private(set) var box: CursorBox!

    init(in type: String? = nil) {
        self.type = type
        box = CursorBox { [unowned self] in question() }
        report()
    }

    private func question() -> Bool {
        guard canAsk else { return false }
        questions += 1
        if answers {
            Task {
                try? await Task.sleep(for: .milliseconds(30))
                report()
            }
        }
        return true
    }

    func report() {
        box.report(isSecure: false, contentType: type)
    }
}

@MainActor
@Suite("The box the keyboard types into")
struct CursorBoxTests {
    @Test("Nothing is typed into a code box that the cursor reached unnoticed, and the keyboard locks")
    func quietMoveToCode() async {
        let phone = QuietPhone()
        #expect(await phone.box.mayType())
        phone.type = "one-time-code"
        #expect(await !phone.box.mayType())
        #expect(phone.box.isSecret)
    }

    @Test("The lock opens by itself after the cursor left the code box unnoticed")
    func quietMoveBack() async {
        let phone = QuietPhone(in: "one-time-code")
        #expect(phone.box.isSecret)
        phone.type = nil
        await phone.box.watchWhileSecret()
        #expect(!phone.box.isSecret)
        #expect(await phone.box.mayType())
    }

    @Test("A double tap types a value once, also if the second tap comes right after the answer")
    func doubleTap() async {
        let phone = QuietPhone()
        phone.answers = false
        async let first = phone.box.mayType()
        while phone.questions == 0 { await Task.yield() }
        #expect(await !phone.box.mayType())
        phone.report()
        #expect(await !phone.box.mayType())
        #expect(await first)
        #expect(await phone.box.mayType())
    }

    @Test("Without an answer the last report counts")
    func noAnswer() async {
        let normal = QuietPhone()
        normal.answers = false
        #expect(await normal.box.mayType())
        #expect(normal.questions == 1)
        let code = QuietPhone(in: "one-time-code")
        code.canAsk = false
        #expect(await !code.box.mayType())
        code.type = nil
        code.report()
        #expect(await code.box.mayType())
    }
}
