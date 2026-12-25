import Foundation
import JavaScriptCore
import Testing
@testable import VaultKit

@Suite("Issue 3: applications, the CSV and Google Sheets")
final class Issue3ExportTests {
    private let store = VaultStore(
        directory: FileManager.default.temporaryDirectory.appending(path: "issue3-\(UUID().uuidString)")
    )

    deinit { try? FileManager.default.removeItem(at: store.directory) }

    @Test("43: three steps of one form end as one application with every answer, and one row")
    func threeSteps() async throws {
        let bridge = BridgeDispatcher(store: store)
        for answers in [["Email": "alex@example.com"], ["Major": "Math", "School": "UC Berkeley"], ["Start date": "June"]] {
            #expect(await bridge.record(VaultMutation(kind: "recordSubmission", application: .made("form", answers))) == "mutationOk")
        }
        let list = await store.loadApplications()
        #expect(list.map(\.id) == ["form"])
        #expect(list.first?.answers.map(\.question).sorted() == ["Email", "Major", "School", "Start date"])
        #expect(ApplicationSheet.exportCSV(list).split(separator: "\n").count == 2)
        #expect(SheetSettings(syncedIds: ["form"]).waiting(list).isEmpty)
    }

    @Test("27: a row whose confirmation got lost is not sent twice, and another role at the company gets its own")
    func sheetRetry() throws {
        var sheet: [Any] = []
        // As the Mac app does it: read the ids the sheet already has, then add the rest.
        func sync(_ waiting: [SubmittedApplication]) throws {
            let tab: [String: Any] = ["properties": ["sheetId": 0, "title": GoogleSheetsOAuth.tab], "data": [["rowData": sheet]]]
            let listing = try GoogleSheetsOAuth.listing(from: JSONSerialization.data(withJSONObject: ["sheets": [tab]]))
            let missing = waiting.filter { !listing.ids.contains($0.id) }
            guard !missing.isEmpty else { return }
            sheet += try rows(GoogleSheetsOAuth.appendRequest(missing, to: "sheet", tab: listing.tab, token: "t"))
        }
        let engineer = SubmittedApplication.made("one"), designer = SubmittedApplication.made("two", title: "Designer at Acme")
        for _ in 1...2 { try sync([engineer]) }
        #expect(sheet.count == 1)
        try sync([engineer, designer])
        #expect(sheet.count == 2)
    }

    // The script behind the web app URL, on a made-up sheet that refuses anything but plain text.
    private func sheetScript() throws -> JSContext {
        let script = try #require(JSContext())
        script.evaluateScript("""
        const sheet = {
          rows: [["Date applied"]], notes: [""], formats: [""],
          getLastRow: () => sheet.rows.length,
          insertRowBefore: (row) => [sheet.rows, sheet.notes, sheet.formats].forEach((list) => list.splice(row - 1, 0, "")),
          getRange: (row, column, count = 1, width = 1) => {
            const at = row - 1;
            return {
              getValues: () => sheet.rows.slice(at, at + count).map((cells) => cells.slice(0, width)),
              getNotes: () => sheet.notes.slice(at, at + count).map((note) => [note]),
              setNote: (note) => { sheet.notes[at] = note; },
              setNumberFormat(format) { sheet.formats[at] = format; return this; },
              setValues([cells]) { if (sheet.formats[at] !== "@") throw Error("not plain text"); sheet.rows[at] = cells; }
            };
          }
        };
        const SpreadsheetApp = { getActiveSpreadsheet: () => ({ getSheets: () => [sheet] }) };
        const LockService = { getDocumentLock: () => ({ waitLock() {}, releaseLock() {} }) };
        const ContentService = { MimeType: {}, createTextOutput: (text) => ({ setMimeType: () => text }) };
        """)
        let repo = (1...5).reduce(URL(filePath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        script.evaluateScript(try String(contentsOf: repo.appending(path: "scripts/sheet/Code.gs"), encoding: .utf8))
        #expect(script.exception == nil)
        return script
    }

    @Test("27, 54: the web app keeps one row when its answer got lost, adds another role, and stores a formula as text")
    func webAppRetry() throws {
        let script = try sheetScript()
        let webhook = try #require(URL(string: "https://script.google.com/macros/s/abc/exec"))
        func send(_ list: [SubmittedApplication]) throws -> Set<String> {
            let body = try #require(ApplicationSheet.request(for: list, to: webhook)?.httpBody)
            let event = ["postData": ["contents": String(bytes: body, encoding: .utf8)]]
            let reply = try #require(script.objectForKeyedSubscript("doPost").call(withArguments: [event])?.toString())
            return try ApplicationSheet.parseSyncedIds(from: Data(reply.utf8))
        }
        let engineer = SubmittedApplication.made("one"), designer = SubmittedApplication.made("two", title: "=1+1 at Acme")
        for _ in 1...2 { #expect(try send([engineer]) == ["one"]) }
        #expect(script.evaluateScript("sheet.rows.length").toInt32() == 2)
        #expect(try send([engineer, designer]) == ["one", "two"])
        #expect(script.evaluateScript("sheet.rows.map((cells) => cells[2] || '').join()").toString() == ",=1+1,Engineer")
        #expect(script.exception == nil)
    }

    private func rows(_ request: URLRequest) throws -> [[String: Any]] {
        let body = try JSONSerialization.jsonObject(with: #require(request.httpBody)) as? [String: Any]
        let append = (body?["requests"] as? [[String: Any]])?.first?["appendCells"] as? [String: Any]
        return try #require(append?["rows"] as? [[String: Any]])
    }

    @Test("28: secrets are not saved, and no answer at all reaches the CSV or Google Sheets")
    func exportPrivacy() async throws {
        let bridge = BridgeDispatcher(store: store)
        let answers = ["Password": "marker-1", "One-time code": "marker-2", "Security code": "marker-3", "Why us?": "answer-4"]
        #expect(await bridge.record(VaultMutation(kind: "recordSubmission", application: .made("one", answers))) == "mutationOk")
        let file = try String(contentsOf: await store.applicationsURL, encoding: .utf8)
        #expect(!file.contains("marker-"))
        #expect(file.contains("answer-4"))

        let list = await store.loadApplications()
        let webhook = try #require(URL(string: "https://script.google.com/macros/s/abc/exec"))
        let requests = [ApplicationSheet.request(for: list, to: webhook), GoogleSheetsOAuth.appendRequest(list, to: "s", tab: 0, token: "t")]
        let sent = try requests.map { try #require($0?.httpBody.flatMap { String(bytes: $0, encoding: .utf8) }) }
        for text in sent + [ApplicationSheet.exportCSV(list)] {
            #expect(text.contains("Engineer"))
            #expect(!text.contains("marker-") && !text.contains("answer-4"))
        }
    }

    // As a spreadsheet reads it: outside quotes a carriage return ends a row too.
    private func cells(_ csv: String) -> [[String]] {
        var (rows, cell, isQuoted) = ([[String]](), "", false)
        var row: [String] = []
        for char in csv.unicodeScalars {
            switch char {
            case "\"": isQuoted.toggle()
            case "," where !isQuoted: (row, cell) = (row + [cell], "")
            case "\n" where !isQuoted, "\r" where !isQuoted: (rows, row, cell) = (rows + [row + [cell]], [], "")
            default: cell.unicodeScalars.append(char)
            }
        }
        return rows + [row + [cell]]
    }

    @Test("54: text that starts like a formula stays text in the CSV and in Google Sheets", arguments: [
        "=1+1", "+1", "-1", "@SUM(1)", "\t=1", "\r=1", "\n=1", "\r\n=1", "=\u{200D}1+1", "Engineer\r=1+1", "Engineer\r\n=1+1",
        "Engineer\n=1+1", "a\",=1+1"
    ])
    func formulas(role: String) throws {
        let list = [SubmittedApplication.made("one", title: "\(role) at Acme")]
        let table = cells(ApplicationSheet.exportCSV(list))
        #expect(table.count == 2)
        #expect(table.allSatisfy { $0.count == ApplicationSheet.columns.count })
        for cell in table.joined() { #expect(cell.unicodeScalars.first.map { !"=+-@\t\r\n".unicodeScalars.contains($0) } ?? true) }

        let row = try #require(rows(GoogleSheetsOAuth.appendRequest(list, to: "s", tab: 0, token: "t")).first?["values"] as? [[String: Any]])
        for cell in row { #expect((cell["userEnteredValue"] as? [String: Any])?.keys.sorted() == ["stringValue"]) }
    }
}
