import SwiftUI
import VaultKit

// Every row reads "Not answered" until the person picks one, so an empty vault never looks like a yes.
struct WorkAuthPickers: View {
    let saved: WorkAuthEntry?
    let save: (WorkAuthEntry) -> Void
    @State private var started = WorkAuthAnswers()

    var body: some View {
        row("Authorized to work in the US", \.authorized)
            .onChange(of: saved) { started = WorkAuthAnswers() }
        row("Need visa sponsorship now", \.requiresSponsorshipNow)
        row("Will need visa sponsorship later", \.requiresSponsorshipFuture)
        if saved == nil, started != WorkAuthAnswers() {
            Text("Saved once all three are answered.")
                .font(PrefillType.caption(12))
                .foregroundStyle(PrefillPalette.pencil)
        }
    }

    private func row(_ title: String, _ question: WritableKeyPath<WorkAuthAnswers, Bool?>) -> some View {
        let answers = saved.map { WorkAuthAnswers($0) } ?? started
        return Picker(title, selection: Binding(
            get: { answers[keyPath: question] },
            set: { picked in
                var updated = answers
                updated[keyPath: question] = picked
                if let entry = updated.entry(replacing: saved) { save(entry) } else { started = updated }
            }
        )) {
            if answers[keyPath: question] == nil { Text("Not answered").tag(Bool?.none) }
            Text("Yes").tag(Bool?.some(true))
            Text("No").tag(Bool?.some(false))
        }
    }
}
