import Foundation
import PrefillKit

// Sends each recorded application to the person's Google Sheet, through the Apps Script web
// app they deployed from it (scripts/sheet/Code.gs). Nothing is sent until they add its link.
// An application waits until the sheet answers that it lists it, so a failed send is retried
// the next time the app reads the store.
extension AppModel {
    func sendToSheet() async {
        guard !isSendingToSheet, sheet.isOn, !sheet.waiting(applications).isEmpty else { return }
        isSendingToSheet = true
        defer { isSendingToSheet = false }
        do {
            let listed = try await ApplicationSheet.sendThroughScript(applications, sheet: sheet)
            sheet.listed.formUnion(listed)
            sheet.lastSent = .now
            sheetProblem = nil
            saveSheet()
        } catch {
            sheetProblem = ApplicationSheet.scriptErrorMessage(error)
        }
    }

    // A link that isn't an Apps Script web app's is refused, and nothing changes.
    func setSheetAddress(_ text: String) -> Bool {
        guard sheet.applyAddress(text) else { return false }
        saveSheet()
        Task { await sendToSheet() }
        return true
    }

    func setSheetOn(_ isOn: Bool) {
        sheet.setEnabled(isOn)
        saveSheet()
        if sheet.isOn { Task { await sendToSheet() } }
    }

    func forgetSheet() {
        sheet = SheetSettings()
        sheetProblem = nil
        try? sheetFile.removeAll()
    }

    private func saveSheet() {
        do {
            try sheetFile.write(sheet)
        } catch {
            sheetProblem = String(localized: "Prefill couldn’t save the sheet setting. Try again in a moment.")
        }
    }
}
