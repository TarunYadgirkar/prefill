// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable function_body_length line_length
import Foundation
import Testing
@testable import VaultKit

@Suite("VaultKit Core Tests")
struct VaultKitTests {
    @Test("The keyboard stays out of password and code boxes, also ones that show what is typed")
    func secretBoxes() {
        #expect(SecretGuard.isSecretBox(isSecure: true, contentType: nil))
        for type in ["password", "new-password", "one-time-code"] {
            #expect(SecretGuard.isSecretBox(isSecure: false, contentType: type))
        }
        for type in [nil, "", "username", "email", "tel"] {
            #expect(!SecretGuard.isSecretBox(isSecure: false, contentType: type))
        }
    }

    @Test("Decodes TypeScript VaultDocument JSON byte-for-byte")
    func crossLanguageVaultDecoding() throws {
        let tsJson = """
        {
          "version": 1,
          "updatedAt": "2026-12-01T00:00:00.000Z",
          "identity": {
            "givenName": "Alex",
            "familyName": "Rivera",
            "preferredName": "Alex",
            "pronouns": "they/them",
            "emails": [{"id": "email-1", "value": "alex@berkeley.edu", "role": "school"}],
            "phones": [{"id": "phone-1", "value": "+1 (510) 555-0134", "role": "mobile"}],
            "addresses": [{"id": "addr-1", "role": "current", "street": "2400 Durant Ave", "city": "Berkeley", "state": "CA", "postalCode": "94704", "country": "United States"}]
          },
          "links": [{"id": "link-1", "kind": "github", "url": "https://github.com/alex"}],
          "education": [{"id": "edu-1", "school": "UC Berkeley", "degreeLevel": "bachelors", "degreeName": "Bachelor of Science", "major": "Computer Science", "endDate": {"year": 2027, "month": 5}}],
          "experience": [{"id": "exp-1", "company": "Acme", "title": "Intern", "isCurrent": true}],
          "workAuth": {"US": {"authorized": true, "requiresSponsorshipNow": false, "requiresSponsorshipFuture": false, "visaStatus": "None"}},
          "resumes": [],
          "facts": [{"id": "fact-1", "label": "Notice period", "value": "2 weeks", "matchWords": ["notice"], "source": "manual", "updatedAt": "2026-12-01T00:00:00.000Z"}],
          "policies": {"demographics": "decline", "mutedHosts": []},
          "memory": {"sitePins": [], "questionPicks": [], "modelBindings": {}, "usageLog": []},
          "inbox": []
        }
        """
        let decoded = try JSONDecoder().decode(VaultDocument.self, from: Data(tsJson.utf8))
        #expect(decoded.identity.fullName == "Alex Rivera")
        #expect(decoded.education.first?.endDate == YearMonth(year: 2027, month: 5))
        #expect(decoded.workAuth["US"]?.requiresSponsorshipNow == false)
        #expect(decoded.facts.first?.label == "Notice period")
    }

    @Test("Resume graduation reads from vaults written with and without it")
    func resumeGraduationDecodesBothWays() throws {
        let base = #"{"id":"r1","label":"2028","fileName":"a.pdf","mimeType":"application/pdf","sizeBytes":1,"sha256":"x","isDefault":true"#
        let older = try JSONDecoder().decode(ResumeMeta.self, from: Data((base + "}").utf8))
        #expect(older.graduation == nil)

        var newer = older
        newer.graduation = YearMonth(year: 2030)
        let written = try JSONEncoder().encode(newer)
        #expect(try JSONDecoder().decode(ResumeMeta.self, from: written).graduation == YearMonth(year: 2030))

        // A build that predates the field sees it as an unknown key, which Codable skips.
        let withUnknown = base + #","graduation":{"year":2030},"someLaterField":1}"#
        #expect(try JSONDecoder().decode(ResumeMeta.self, from: Data(withUnknown.utf8)).id == "r1")
    }

    @Test("SecretGuard rejects Luhn cards, SSNs, and password labels")
    func secretGuardChecks() {
        #expect(SecretGuard.isSensitiveValue("4111-1111-1111-1111"))
        #expect(SecretGuard.isSensitiveValue("123-45-6789"))
        #expect(!SecretGuard.isSensitiveValue("University of California, Berkeley"))
        #expect(SecretGuard.isSensitiveLabel("Social Security Number"))
        #expect(!SecretGuard.isSensitiveLabel("Graduation Date"))
    }

    @Test("VaultStore persists vault, resumes, and keyboard snapshot; BridgeDispatcher handles RPCs")
    func storeAndBridgeRoundTrip() async throws {
        let tmp = FileManager.default.temporaryDirectory.appending(path: "vaultkit-\(UUID().uuidString)")
        let kb = FileManager.default.temporaryDirectory.appending(path: "vaultkit-kb-\(UUID().uuidString)")
        defer {
            try? FileManager.default.removeItem(at: tmp)
            try? FileManager.default.removeItem(at: kb)
        }

        let store = VaultStore(directory: tmp, keyboardDirectory: kb)
        var vault = VaultDocument.empty()
        vault.identity.givenName = "Alex"
        vault.identity.familyName = "Rivera"
        vault.identity.emails = [EmailEntry(id: "e1", value: "alex@example.com", role: .personal)]
        try await store.saveVault(vault)

        let pdf = Data("%PDF-1.4\n".utf8)
        let meta = try await store.addResume(fileName: "Alex_Resume.pdf", label: "Default", data: pdf, makeDefault: true)
        let kbSnap = await store.loadKeyboardSnapshot()
        #expect(kbSnap.items.contains { $0.value == "alex@example.com" })

        let bridge = BridgeDispatcher(store: store)
        let snapRes = await bridge.handle(BridgeRequest(type: "getSnapshot", host: "greenhouse.io"))
        #expect(snapRes.type == "snapshot")
        #expect(snapRes.vault?.resumes.first?.id == meta.id)

        let resRes = await bridge.handle(BridgeRequest(type: "getResumeData", resumeId: meta.id))
        #expect(resRes.type == "resumeData")
        #expect(resRes.base64 == pdf.base64EncodedString())
        #expect(resRes.total == nil)

        let tail = await bridge.handle(BridgeRequest(type: "getResumeData", resumeId: meta.id, offset: 4, length: 3))
        #expect(tail.base64 == Data(pdf[4..<7]).base64EncodedString())
        #expect(tail.total == pdf.count)
        let past = await bridge.handle(BridgeRequest(type: "getResumeData", resumeId: meta.id, offset: 99, length: 3))
        #expect(past.base64?.isEmpty == true)

        let mutRes = await bridge.handle(BridgeRequest(
            type: "recordMutation",
            mutation: VaultMutation(kind: "pinSiteItem", host: "greenhouse.io", slotCategory: "email", itemId: "e1")
        ))
        #expect(mutRes.type == "mutationOk")
        #expect(mutRes.vault?.memory.sitePins.first?.itemId == "e1")

        let notPDF = await bridge.handle(BridgeRequest(
            type: "recordMutation",
            mutation: VaultMutation(kind: "addResume", fileName: "x.pdf", base64: Data("hello".utf8).base64EncodedString())
        ))
        #expect(notPDF.type == "error")
        let added = await bridge.handle(BridgeRequest(
            type: "recordMutation",
            mutation: VaultMutation(kind: "addResume", fileName: "Alex_2030.pdf", base64: Data("%PDF-1.7\n2030".utf8).base64EncodedString())
        ))
        #expect(added.type == "mutationOk")
        #expect(added.vault?.resumes.map(\.fileName) == ["Alex_Resume.pdf", "Alex_2030.pdf"])
        #expect(added.vault?.resumes.last?.isDefault == false)
    }

    @Test("ApplicationSheet validates Apps Script URL and formats CSV")
    func sheetValidationAndCSV() {
        #expect(ApplicationSheet.validatedWebhookURL("https://script.google.com/macros/s/AKfycb123/exec") != nil)
        #expect(ApplicationSheet.validatedWebhookURL("https://evil.example.com/exec") == nil)
        let app = SubmittedApplication(
            id: "a1",
            submittedAt: "2026-12-01T10:00:00Z",
            host: "jobs.ashbyhq.com",
            path: "/notion/apply",
            title: "SWE Intern @ Notion",
            emailUsed: "alex@berkeley.edu"
        )
        let row = ApplicationSheet.row(for: app)
        #expect(row.cells[1] == "Notion")
        #expect(row.cells[2] == "SWE Intern")
        #expect(row.cells[3] == "Internship")
        let csv = ApplicationSheet.exportCSV([app])
        #expect(csv.contains("Date applied,Company,Role"))
        #expect(csv.contains("Notion,SWE Intern,Internship"))
    }

    @Test("VaultDocument.merged unions concurrent edits without clobbering")
    func vaultMergePreservesBothSides() {
        var mac = VaultDocument.empty()
        mac.identity.givenName = "Alex"
        mac.identity.emails = [EmailEntry(id: "e1", value: "alex@work.com", role: .work)]
        mac.facts = [FactEntry(id: "f1", label: "Notice", value: "2 weeks", updatedAt: "2026-12-06T10:00:00Z")]

        var phone = VaultDocument.empty()
        phone.identity.familyName = "Rivera"
        phone.identity.emails = [EmailEntry(id: "e2", value: "alex@berkeley.edu", role: .school)]
        phone.memory.sitePins = [SitePin(host: "greenhouse.io", slotCategory: "email", itemId: "e2", updatedAt: "2026-12-06T11:00:00Z")]

        let merged = mac.merged(with: phone)
        #expect(merged.identity.fullName == "Alex Rivera")
        #expect(merged.identity.emails.count == 2)
        #expect(merged.facts.count == 1)
        #expect(merged.memory.sitePins.first?.itemId == "e2")
    }

    @Test("ContactsImporter parses graduation date and degree level")
    func contactsImporterParsers() {
        #expect(ContactsImporter.parseYearMonth("May 2027") == YearMonth(year: 2027, month: 5))
        #expect(ContactsImporter.parseYearMonth("2027-05") == YearMonth(year: 2027, month: 5))
        #expect(ContactsImporter.inferDegreeLevel("Bachelor of Science") == .bachelors)
        #expect(ContactsImporter.inferDegreeLevel("Ph.D. in CS") == .phd)
    }

    @Test("GoogleSheetsOAuth parses listing notes and builds append request")
    func googleSheetsListingAndAppend() throws {
        let json = """
        {"sheets":[{"properties":{"sheetId":42,"title":"Applications"},"data":[{"rowData":[{"values":[{"note":"Prefill app-1"}]}]}]}]}
        """
        let listing = try GoogleSheetsOAuth.listing(from: Data(json.utf8))
        #expect(listing.tab == 42)
        #expect(listing.ids.contains("app-1"))
        let app = SubmittedApplication(id: "app-2", submittedAt: "2026-12-06T12:00:00Z", host: "greenhouse.io", path: "/acme", title: "SWE @ Acme")
        let req = GoogleSheetsOAuth.appendRequest([app], to: "sheet123", tab: 42, token: "tok")
        #expect(req.url?.absoluteString.contains("sheet123:batchUpdate") == true)
    }

    @Test("LegacyPrefillMigrator imports applications, card-copy, and sheet settings read-only")
    func legacyMigration() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "legacy-mig-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let appId = UUID()
        let appsJson = """
        [
          {
            "id": "\(appId.uuidString)",
            "date": 786240000,
            "host": "jobs.lever.co",
            "path": "/acme/123",
            "title": "Acme - Backend Engineer",
            "fields": [
              {"question": "Email", "answer": "alex@berkeley.edu"},
              {"question": "SSN", "answer": "123-45-6789"}
            ],
            "files": [{"question": "Resume", "name": "Alex_Resume.pdf"}]
          }
        ]
        """
        try Data(appsJson.utf8).write(to: dir.appending(path: "applications.json"))

        let cardCopyJson = """
        {
          "isStopped": false,
          "entries": {
            "f-1": {"body": {"field": {"_0": {"label": "School", "value": "UC Berkeley", "matchWords": ["university"]}}}},
            "f-2": {"body": {"field": {"_0": {"label": "Notice Period", "value": "2 weeks", "matchWords": ["notice"]}}}},
            "f-3": {"body": {"field": {"_0": {"label": "Social Security Number", "value": "123-45-6789", "matchWords": []}}}},
            "l-1": {"body": {"link": {"_0": {"label": "GitHub", "payload": {"link": {"_0": "https://github.com/alex"}}}}}},
            "e-1": {"body": {"email": {"_0": {"label": "School", "payload": {"email": {"_0": "alex@berkeley.edu"}}}}}},
            "m-1": {"body": {"mute": {"_0": "spam.example.com"}}},
            "u-1": {"body": {"usage": {"_0": {"host": "example.com"}}}}
          }
        }
        """
        try Data(cardCopyJson.utf8).write(to: dir.appending(path: "card-copy.json"))

        let sheetJson = """
        {
          "isOn": true,
          "spreadsheet": {"id": "sheet_abc_123", "url": "https://docs.google.com/spreadsheets/d/sheet_abc_123/edit"},
          "listed": ["\(appId.uuidString)"],
          "lastSent": 786240000
        }
        """
        try Data(sheetJson.utf8).write(to: dir.appending(path: "google-sheet.json"))

        let res = LegacyPrefillMigrator.migrate(from: [dir])
        #expect(res.importedApplications == 1)
        #expect(res.applications.first?.id == appId.uuidString)
        #expect(res.applications.first?.emailUsed == "alex@berkeley.edu")
        #expect(res.applications.first?.resumeFileName == "Alex_Resume.pdf")
        #expect(res.applications.first?.answers.count == 1)
        #expect(res.vault.education.first?.school == "UC Berkeley")
        #expect(res.vault.facts.contains { $0.label == "Notice Period" && $0.value == "2 weeks" })
        #expect(!res.vault.facts.contains { $0.label == "Social Security Number" })
        #expect(res.vault.links.first?.kind == .github)
        #expect(res.vault.identity.emails.first?.role == .school)
        #expect(res.vault.policies.mutedHosts.contains("spam.example.com"))
        #expect(res.importedSheet == true)
        #expect(res.sheetSettings?.spreadsheet?.id == "sheet_abc_123")
        #expect(res.sheetSettings?.syncedIds.contains(appId.uuidString) == true)
    }

    @Test("ApplicationSheet parses company and role across ATS boards")
    func companyAndRoleParsing() {
        let gh = SubmittedApplication(host: "job-boards.greenhouse.io", path: "/stripe/jobs/1", title: "Job Application for SWE Intern at Stripe")
        #expect(ApplicationSheet.companyAndRole(gh) == ("Stripe", "SWE Intern"))

        let lever = SubmittedApplication(host: "jobs.lever.co", path: "/figma/abc", title: "Figma - Design Engineer")
        #expect(ApplicationSheet.companyAndRole(lever) == ("Figma", "Design Engineer"))

        let wd = SubmittedApplication(host: "nvidia.wd5.myworkdayjobs.com", path: "/en-US/NVIDIAExternalCareerSite/job/1", title: "Systems Intern")
        #expect(ApplicationSheet.companyAndRole(wd) == ("Nvidia", "Systems Intern"))

        let icims = SubmittedApplication(host: "us-careers-rivian.icims.com", path: "/jobs/1234/software-engineer-intern/job", title: "Software Engineer Intern in Palo Alto, CA | Careers at Rivian")
        #expect(ApplicationSheet.companyAndRole(icims) == ("Rivian", "Software Engineer Intern"))
    }
}
