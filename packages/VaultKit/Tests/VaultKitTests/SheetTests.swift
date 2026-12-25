import Foundation
import Testing
@testable import VaultKit

private func application(_ id: String = "a", host: String = "x.com", path: String = "/", title: String = "Engineer") -> SubmittedApplication {
    SubmittedApplication(id: id, submittedAt: "2026-12-25T01:30:00.000Z", host: host, path: path, title: title)
}

@Suite("Application sheet")
struct SheetTests {
    @Test("Company from a two-part country domain or an embedded Greenhouse form", arguments: [
        ("careers.bbc.co.uk", "/apply", "Bbc"),
        ("jobs.example.com.au", "/apply", "Example"),
        ("example.co.uk", "/apply", "Example"),
        ("careers.example.com", "/apply", "Example"),
        ("boards.greenhouse.io", "/embed/job_app", "Greenhouse"),
        ("boards.greenhouse.io", "/acme/jobs/1", "Acme")
    ])
    func company(host: String, path: String, expected: String) {
        #expect(ApplicationSheet.companyAndRole(application(host: host, path: path)).0 == expected)
    }

    @Test("The sheet shows the day it was where the user is")
    func localDay() throws {
        let sent = try Date("2026-12-25T01:30:00Z", strategy: .iso8601)
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: sent)
        let here = try "\(#require(parts.year))-\(#require(parts.month))-\(#require(parts.day))"
        let cells = ApplicationSheet.row(for: application()).cells
        #expect(cells[0] == here)
        #expect(cells[5] == here)
    }

    @Test("Days follow the time zone, and an unknown date is shown as it is")
    func days() throws {
        let losAngeles = try #require(TimeZone(identifier: "America/Los_Angeles"))
        #expect(ApplicationSheet.day(of: "2026-12-25T01:30:00.000Z", in: losAngeles) == "2026-12-24")
        #expect(ApplicationSheet.day(of: "2026-12-25T01:30:00Z", in: losAngeles) == "2026-12-24")
        #expect(ApplicationSheet.day(of: "2026-12-25T09:30:00Z", in: losAngeles) == "2026-12-25")
        #expect(ApplicationSheet.day(of: "2026-12-25", in: losAngeles) == "2026-12-25")
    }

    private let old = GoogleSheetsOAuth.Spreadsheet(id: "old", url: URL(string: "https://docs.google.com/spreadsheets/d/old")!)
    private let new = GoogleSheetsOAuth.Spreadsheet(id: "new", url: URL(string: "https://docs.google.com/spreadsheets/d/new")!)
    private let script = URL(string: "https://script.google.com/macros/s/AKfycb1/exec")
    private let otherScript = URL(string: "https://script.google.com/macros/s/AKfycb2/exec")

    @Test("A new sheet gets the earlier applications; the same one doesn't get them twice")
    func newDestination() {
        let apps = [application("a"), application("b")]
        var settings = SheetSettings(spreadsheet: old, isEnabled: true, syncedIds: ["a", "b"])
        settings.setDestination(spreadsheet: old, webhookURL: script)
        #expect(settings.waiting(apps).isEmpty)
        settings.setDestination(spreadsheet: new, webhookURL: script)
        #expect(settings.waiting(apps).count == 2)
        #expect(settings.isEnabled)

        var linked = SheetSettings(webhookURL: script, isEnabled: true, syncedIds: ["a", "b"])
        linked.setDestination(spreadsheet: nil, webhookURL: script)
        #expect(linked.waiting(apps).isEmpty)
        linked.setDestination(spreadsheet: nil, webhookURL: otherScript)
        #expect(linked.waiting(apps).count == 2)
    }

    @Test("With no sheet and no link, nothing is sent")
    func noDestination() {
        var settings = SheetSettings(webhookURL: script, spreadsheet: old, isEnabled: true, syncedIds: ["a"])
        settings.setDestination(spreadsheet: nil, webhookURL: nil)
        #expect(settings == SheetSettings())

        // Turned off in the old app: clearing the link must not turn the sheet on.
        var off = SheetSettings(webhookURL: script, spreadsheet: old)
        off.setDestination(spreadsheet: old, webhookURL: nil)
        #expect(!off.isEnabled)
    }

    @Test("Sends in batches the script accepts, including what is recorded meanwhile")
    func batches() async throws {
        var apps = (0..<300).map { application("\($0)") }
        var synced: Set<String> = []
        var sizes: [Int] = []
        let count = try await ApplicationSheet.sendWaiting {
            apps.filter { !synced.contains($0.id) }
        } send: { batch in
            sizes.append(batch.count)
            if sizes.count == 2 { apps.append(application("late")) }
            return Set(batch.map(\.id))
        } didSend: {
            synced.formUnion($0)
        }
        #expect(sizes == [200, 100, 1])
        #expect(count == 301)
    }

    @Test("Stops when the sheet takes none of a batch")
    func refusedBatch() async throws {
        let count = try await ApplicationSheet.sendWaiting { [application()] } send: { _ in ["someone else's"] } didSend: { _ in
            Issue.record("Nothing was taken")
        }
        #expect(count == 0)
    }

    @Test("A stopped sync saves nothing, even if its request got through")
    func stoppedSync() async {
        let task = Task {
            try await ApplicationSheet.sendWaiting { [application()] } send: { _ in
                withUnsafeCurrentTask { $0?.cancel() }
                return ["a"]
            } didSend: { _ in
                Issue.record("Saved after being stopped")
            }
        }
        await #expect(throws: CancellationError.self) { try await task.value }
    }
}
