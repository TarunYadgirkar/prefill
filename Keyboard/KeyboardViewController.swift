import SwiftUI
import UIKit
import VaultKit

// What the cursor is in. It can move to a password or code box without the keyboard closing in between.
@Observable
private final class CursorBox {
    var isSecret = false
}

final class KeyboardViewController: UIInputViewController {
    private let box = CursorBox()

    override func viewDidLoad() {
        super.viewDidLoad()
        let keyboardGroup = (Bundle.main.object(forInfoDictionaryKey: "PrefillKeyboardGroup") as? String)
            ?? "group.com.tarunyadgirkar.prefill.dev.keyboard"
        let store = VaultStore.shared(
            appGroup: keyboardGroup,
            keyboardGroup: keyboardGroup
        )
        checkBox()
        let host = UIHostingController(rootView: KeyboardPickerView(
            store: store,
            hasFullAccess: hasFullAccess,
            box: box,
            onInsert: { [weak self] text in
                guard let self else { return }
                checkBox()
                guard !box.isSecret else { return }
                textDocumentProxy.insertText(text)
                advanceToNextInputMode()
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
        checkBox()
    }

    override func textDidChange(_ textInput: (any UITextInput)?) {
        super.textDidChange(textInput)
        checkBox()
    }

    private func checkBox() {
        let type = textDocumentProxy.textContentType.flatMap { $0 }
        box.isSecret = SecretGuard.isSecretBox(isSecure: textDocumentProxy.isSecureTextEntry == true, contentType: type?.rawValue)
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
            guard hasFullAccess, !box.isSecret else { return }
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
