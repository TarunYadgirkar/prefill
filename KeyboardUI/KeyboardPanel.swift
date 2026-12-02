import PrefillKit
import SwiftUI

enum KeyboardCategory: String, CaseIterable, Identifiable {
    case all, contact, links, answers

    var id: String { rawValue }

    var title: LocalizedStringResource {
        switch self {
        case .all: "All"
        case .contact: "Contact"
        case .links: "Links"
        case .answers: "Answers"
        }
    }

    func matches(_ value: KeyboardValue) -> Bool {
        switch self {
        case .all: true
        case .contact: value.kind == .name || value.kind == .email || value.kind == .phone || value.kind == .address
        case .links: value.kind == .link
        case .answers: value.kind == .custom
        }
    }
}

// The Prefill keyboard: a row of the person's values, likeliest first, over one row of keys.
// A tap types the value and hands the person back to their own keyboard.
struct KeyboardPanel: View {
    enum Content {
        case values([KeyboardValue])
        case needsApp, needsFullAccess, notHere
    }

    let content: Content
    let returnLabel: String
    let actions: KeyboardActions
    @State private var selectedCategory: KeyboardCategory = .all

    var body: some View {
        VStack(spacing: KeyboardMetrics.gap) {
            row
                .frame(maxWidth: .infinity)
                .frame(height: KeyboardMetrics.chipHeight)
            KeyboardBar(
                returnLabel: returnLabel,
                actions: actions,
                categories: availableCategories,
                selectedCategory: $selectedCategory
            )
        }
        .padding(.top, KeyboardMetrics.top)
        .padding(.bottom, KeyboardMetrics.bottom)
        .frame(height: KeyboardMetrics.height)
        .background(KeyboardPalette.surface)
    }

    private var availableCategories: [KeyboardCategory] {
        guard case .values(let values) = content else { return [] }
        let nonEmpty = KeyboardCategory.allCases.filter { $0 != .all && values.contains(where: $0.matches) }
        return nonEmpty.count > 1 ? [.all] + nonEmpty : []
    }

    @ViewBuilder private var row: some View {
        switch content {
        case .values(let values):
            let filtered = values.filter(selectedCategory.matches)
            KeyboardChipRow(values: filtered.isEmpty ? values : filtered, insert: actions.insert)
        case .needsApp: KeyboardEmptyLine(text: Text("Open Prefill once to share your info."))
        case .needsFullAccess: KeyboardEmptyLine(text: Text("Turn on Allow Full Access for Prefill in Settings."))
        case .notHere: KeyboardEmptyLine(text: Text("Prefill doesn’t type passwords or codes."))
        }
    }
}

private struct KeyboardChipRow: View {
    let values: [KeyboardValue]
    let insert: (KeyboardValue) -> Void

    var body: some View {
        GeometryReader { proxy in
            ScrollView(.horizontal) {
                KeyboardChipLayout(
                    visibleWidth: proxy.size.width - KeyboardMetrics.rowInset,
                    maxChipWidth: proxy.size.width * KeyboardMetrics.chipMaxShare
                ) {
                    ForEach(values) { value in
                        KeyboardChip(value: value) { insert(value) }
                    }
                }
                .frame(height: proxy.size.height)
            }
            .contentMargins(.horizontal, KeyboardMetrics.rowInset, for: .scrollContent)
            .scrollIndicators(.hidden)
            // The keyboard host gives the panel a top inset, and iOS 26's soft scroll edge
            // blurred the whole chip row under it (seen in Safari on the iPhone).
            .scrollEdgeEffectHidden(true, for: .all)
            // Back to the start whenever the order changes, so the likeliest value is in view.
            .id(values.map(\.id))
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }
}

private struct KeyboardChip: View {
    let value: KeyboardValue
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 0) {
                Text(value.label)
                    .font(.footnote)
                    .foregroundStyle(KeyboardPalette.caption)
                    .truncationMode(.tail)
                Text(value.shownText)
                    .font(.callout)
                    .foregroundStyle(KeyboardPalette.value)
                    .truncationMode(.middle)
            }
            .lineLimit(1)
            .padding(.horizontal, KeyboardMetrics.chipPadding)
            .frame(maxHeight: .infinity, alignment: .leading)
        }
        .buttonStyle(KeyboardKeyStyle())
        .accessibilityLabel(Text(verbatim: "\(value.shownText), \(value.label)"))
        .accessibilityHint(Text("Types it and returns to your keyboard"))
    }
}

private struct KeyboardEmptyLine: View {
    let text: Text

    var body: some View {
        text
            .font(.callout)
            .foregroundStyle(KeyboardPalette.caption)
            .multilineTextAlignment(.center)
            .lineLimit(2)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, KeyboardMetrics.rowPadding)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }
}
