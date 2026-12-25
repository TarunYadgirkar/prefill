import Foundation
import Testing
@testable import VaultKit

@Suite("Work authorization in the apps")
struct WorkAuthAnswersTests {
    @Test("Nothing saved is not a yes")
    func status() {
        var vault = VaultDocument.empty()
        #expect(vault.usWorkAuthStatus == "Not answered")
        vault.workAuth["CA"] = WorkAuthEntry()
        #expect(vault.usWorkAuthStatus == "Not answered")
        vault.workAuth["US"] = WorkAuthEntry(authorized: true)
        #expect(vault.usWorkAuthStatus == "Authorized")
        vault.workAuth["US"] = WorkAuthEntry(authorized: true, requiresSponsorshipNow: true)
        #expect(vault.usWorkAuthStatus == "Needs visa")
        vault.workAuth["US"] = WorkAuthEntry(authorized: false)
        #expect(vault.usWorkAuthStatus == "Not authorized")
    }

    @Test("One answer says nothing about the other two")
    func partial() {
        var picked = WorkAuthAnswers()
        picked.authorized = true
        #expect(picked.entry(replacing: nil) == nil)
        picked.requiresSponsorshipFuture = true
        #expect(picked.entry(replacing: nil) == nil)
        picked.requiresSponsorshipNow = false
        #expect(picked.entry(replacing: nil) == WorkAuthEntry(authorized: true, requiresSponsorshipFuture: true))
    }

    @Test("Changing one saved answer keeps the rest")
    func change() {
        let saved = WorkAuthEntry(authorized: true, requiresSponsorshipFuture: true, visaStatus: "F-1")
        var picked = WorkAuthAnswers(saved)
        picked.requiresSponsorshipNow = true
        #expect(picked.entry(replacing: saved) == WorkAuthEntry(
            authorized: true, requiresSponsorshipNow: true, requiresSponsorshipFuture: true, visaStatus: "F-1"
        ))
    }
}
