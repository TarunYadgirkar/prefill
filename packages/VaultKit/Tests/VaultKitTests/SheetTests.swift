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
}
