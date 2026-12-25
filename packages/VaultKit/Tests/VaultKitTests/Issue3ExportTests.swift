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

    private func rows(_ request: URLRequest) throws -> [[String: Any]] {
        let body = try JSONSerialization.jsonObject(with: #require(request.httpBody)) as? [String: Any]
        let append = (body?["requests"] as? [[String: Any]])?.first?["appendCells"] as? [String: Any]
        return try #require(append?["rows"] as? [[String: Any]])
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
        "=1+1", "+1", "-1", "@SUM(1)", "\t=1", "\r=1", "Engineer\r=1+1", "Engineer\r\n=1+1", "Engineer\n=1+1", "a\",=1+1"
    ])
    func formulas(role: String) throws {
        let list = [SubmittedApplication.made("one", title: "\(role) at Acme")]
        let table = cells(ApplicationSheet.exportCSV(list))
        #expect(table.count == 2)
        #expect(table.allSatisfy { $0.count == ApplicationSheet.columns.count })
        for cell in table.joined() { #expect(cell.first.map { !"=+-@\t\r".contains($0) } ?? true) }

        let row = try #require(rows(GoogleSheetsOAuth.appendRequest(list, to: "s", tab: 0, token: "t")).first?["values"] as? [[String: Any]])
        for cell in row { #expect((cell["userEnteredValue"] as? [String: Any])?.keys.sorted() == ["stringValue"]) }
    }
}
