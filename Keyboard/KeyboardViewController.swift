import SwiftUI
import UIKit
import VaultKit

final class KeyboardViewController: UIInputViewController {
    private lazy var box = CursorBox { [weak self] in self?.askForBox() ?? false }

    override func viewDidLoad() {
        super.viewDidLoad()
        let keyboardGroup = (Bundle.main.object(forInfoDictionaryKey: "PrefillKeyboardGroup") as? String)
            ?? "group.com.tarunyadgirkar.prefill.dev.keyboard"
        let store = VaultStore.shared(
            appGroup: keyboardGroup,
            keyboardGroup: keyboardGroup
        )
        reportBox()
        let host = UIHostingController(rootView: KeyboardPickerView(
            store: store,
            hasFullAccess: hasFullAccess,
            box: box,
            onInsert: { [weak self] text in
                Task {
                    guard let self, await self.box.mayType() else { return }
                    self.textDocumentProxy.insertText(text)
                    self.advanceToNextInputMode()
                }
            },
            onNextKeyboard: { [weak self] in
                self?.advanceToNextInputMode()
            }
        ))
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            host.view.heightAnchor.constraint(equalToConstant: 148)
        ])
        host.didMove(toParent: self)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        reportBox()
    }

    override func textDidChange(_ textInput: (any UITextInput)?) {
        super.textDidChange(textInput)
        reportBox()
    }

    private func reportBox() {
        let type = textDocumentProxy.textContentType.flatMap { $0 }
        box.report(isSecure: textDocumentProxy.isSecureTextEntry == true, contentType: type?.rawValue)
    }

    // iOS ignores a step longer than the text, but reports the box after it. WebKit keeps only the lower 32 bits, so the
    // largest Int would move the cursor by one. With text selected, the step would drop the selection in some apps.
    private func askForBox() -> Bool {
        guard textDocumentProxy.selectedText?.isEmpty != false else { return false }
        textDocumentProxy.adjustTextPosition(byCharacterOffset: 1 << 32)
        return true
    }
}

private enum KeyboardFilter: String, CaseIterable, Identifiable {
    case all = "All"
    case contact = "Contact"
    case links = "Links"
    case answers = "Answers"

    var id: String { rawValue }

    func matches(_ item: KeyboardItem) -> Bool {
        switch self {
        case .all: true
        case .contact: item.category == "Identity" || item.category == "Email" || item.category == "Phone"
        case .links: item.category == "Link"
        case .answers: item.category == "Education" || item.category == "Fact"
        }
    }
}

private struct KeyboardPickerView: View {
    let store: VaultStore
    let hasFullAccess: Bool
    let box: CursorBox
    let onInsert: (String) -> Void
    let onNextKeyboard: () -> Void
    @State private var items: [KeyboardItem] = []
    @State private var filter: KeyboardFilter = .all

    private var filteredItems: [KeyboardItem] {
        let list = items.filter(filter.matches)
        return list.isEmpty ? items : list
    }

    var body: some View {
        VStack(spacing: 8) {
            if box.isSecret {
                Text("Prefill doesn't type passwords or codes.")
                    .font(PrefillType.body(14))
                    .foregroundStyle(PrefillPalette.pencil)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if !hasFullAccess {
                Text("Turn on Allow Full Access in Settings to show your Prefill info.")
                    .font(PrefillType.body(14))
                    .foregroundStyle(PrefillPalette.pencil)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if items.isEmpty {
                Text("Open Prefill once to load your info.")
                    .font(PrefillType.body(14))
                    .foregroundStyle(PrefillPalette.pencil)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                chipRow
            }

            HStack(spacing: 8) {
                Button(action: onNextKeyboard) {
                    Image(systemName: "globe")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(PrefillPalette.ink)
                        .frame(width: 34, height: 30)
                        .background(PrefillPalette.surface)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(PrefillPalette.rule, lineWidth: 1)
                        )
                }
                .accessibilityLabel("Next keyboard")

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(KeyboardFilter.allCases) { tab in
                            let selected = filter == tab
                            Button(tab.rawValue) { filter = tab }
                                .font(PrefillType.caption(11).weight(selected ? .semibold : .regular))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(selected ? PrefillPalette.fill : PrefillPalette.surface)
                                .foregroundStyle(selected ? PrefillPalette.onFill : PrefillPalette.ink)
                                .clipShape(Capsule())
                        }
                    }
                }
            }
            .padding(.horizontal, 10)
            .padding(.bottom, 8)
        }
        .padding(.top, 10)
        .frame(maxHeight: .infinity)
        .background(PrefillPalette.canvas)
        .task(id: box.isSecret) {
            guard !box.isSecret else { return await box.watchWhileSecret() }
            guard hasFullAccess else { return }
            let snap = await store.loadKeyboardSnapshot()
            items = snap.items
        }
    }

    @ViewBuilder
    private var chipRow: some View {
        let scroll = ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(filteredItems) { item in
                    Button {
                        onInsert(item.value)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.label)
                                .font(PrefillType.caption(11))
                                .foregroundStyle(PrefillPalette.pencil)
                                .lineLimit(2)
                                .truncationMode(.middle)
                            Text(item.value)
                                .font(PrefillType.body(14).weight(.medium))
                                .foregroundStyle(PrefillPalette.ink)
                                .lineLimit(1)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .frame(maxWidth: 220, alignment: .leading)
                        .background(PrefillPalette.surface)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10)
                                .stroke(PrefillPalette.rule, lineWidth: 1)
                        )
                    }
                }
            }
            .padding(.horizontal, 10)
        }
        if #available(iOS 26.0, *) {
            scroll.scrollEdgeEffectHidden(true, for: .all)
        } else {
            scroll
        }
    }
}
