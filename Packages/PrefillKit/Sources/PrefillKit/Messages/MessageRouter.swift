import Foundation
import os
import Synchronization

// Answers the Safari extension. Runs inside the extension's handler process, which
// inherits the app's Contacts grant; nothing here ever asks for access (REPORT.md,
// Spike results). The app writes AppState, this process only appends ExtensionEvents.
public struct MessageRouter: Sendable {
    static let log = PrefillLog.logger("messages")

    let store: any SharedStore
    let gateway: any ContactsGateway
    let cloudCopy: CloudCardCopyFile?
    let keyboard: KeyboardShare?
    let now: @Sendable () -> Date
    // Since Nov 10 a page's submit no longer adds answers by itself: the apps offer them from
    // the application's record and the person saves them in the Inbox (AnswerOffers). Answers
    // learned before then can still be replaced and undone, which the tests set up with this on.
    let addsLearnedAnswers: Bool

    public init(
        store: any SharedStore, gateway: any ContactsGateway, cloudCopy: CloudCardCopyFile? = nil,
        keyboard: KeyboardShare? = nil, now: @escaping @Sendable () -> Date = Date.init
    ) {
        self.init(
            store: store, gateway: gateway, cloudCopy: cloudCopy, keyboard: keyboard,
            now: now, addsLearnedAnswers: false
        )
    }

    init(
        store: any SharedStore, gateway: any ContactsGateway, cloudCopy: CloudCardCopyFile? = nil,
        keyboard: KeyboardShare? = nil, now: @escaping @Sendable () -> Date, addsLearnedAnswers: Bool
    ) {
        self.store = store
        self.gateway = gateway
        self.cloudCopy = cloudCopy
        self.keyboard = keyboard
        self.now = now
        self.addsLearnedAnswers = addsLearnedAnswers
    }

    public func route(_ message: Any?) -> ExtensionResponse {
        let request: ExtensionRequest
        do {
            request = try MessageCoding.request(from: message)
        } catch {
            Self.log.error("unreadable message: \(MessageCoding.failureName(error), privacy: .public)")
            return .error(reason: "unknown message")
        }
        switch request {
        case .ping: return .pong
        case .capture(let body):
            let response = capture(body)
            refreshKeyboardSnapshot()
            return .capture(response)
        case .linkSuggestions(let body): return .linkSuggestions(linkSuggestions(body))
        case .contactSuggestions(let body): return .contactSuggestions(contactSuggestions(body))
        case .customSuggestions(let body): return .customSuggestions(customSuggestions(body))
        case .pageBootstrap(let body): return .pageBootstrap(pageBootstrap(body))
        default: return other(request)
        }
    }

    func pageBootstrap(_ request: PageBootstrapRequest) -> PageBootstrapResponse {
        let contact = request.contactFields.isEmpty
            ? ContactSuggestionsResponse()
            : contactSuggestions(ContactSuggestionsRequest(host: request.host, fields: request.contactFields))
        let links = request.linkTypes.isEmpty
            ? LinkSuggestionsResponse(links: [])
            : linkSuggestions(LinkSuggestionsRequest(host: request.host, types: request.linkTypes))
        let custom = request.customFields.isEmpty
            ? CustomSuggestionsResponse(fields: [])
            : customSuggestions(CustomSuggestionsRequest(host: request.host, fields: request.customFields))
        return PageBootstrapResponse(contact: contact, links: links, custom: custom)
    }

    private func other(_ request: ExtensionRequest) -> ExtensionResponse {
        if case .answers(let body) = request {
            let response = answers(body)
            refreshKeyboardSnapshot()
            return .answers(response)
        }
        if case .picked(let body) = request {
            let response = picked(body)
            refreshKeyboardSnapshot()
            return .picked(response)
        }
        if case .application(let body) = request { return .application(application(body)) }
        let response = sheet(request)
        if case .undoCapture = request { refreshKeyboardSnapshot() }
        return .popupState(response)
    }

    private func refreshKeyboardSnapshot() {
        guard let keyboard, let state = currentState(), let link = state.cardLink,
              let card = try? gateway.fetchCard(identifier: link.contactIdentifier) else { return }
        let placement = (try? gateway.placement(identifier: link.contactIdentifier)) ?? CardPlacement(onCard: [])
        let memory = Memory.read(card: card, placement: placement, state: state, events: events())
        let picks = (try? keyboard.readPicks().ids) ?? []
        let snapshot = KeyboardSnapshot.make(memory: memory, recentPicks: picks, now: now())
        try? keyboard.writeSnapshot(snapshot)
    }

    static let pageSeenInterval: TimeInterval = 86_400

    // Safari can deliver a capture and a pick to the same handler process at once, and the
    // Mac relay answers connections in parallel. Both read their limits from the events
    // before appending to them, so they run one at a time.
    static let eventLock = Mutex(())

    // A page with contact fields asks for suggestions, which shows the app the extension
    // is allowed to run on websites.
    func notePageSeen() {
        Self.eventLock.withLock { _ in
            let date = now()
            if let seen = events().lastPageSeen, date.timeIntervalSince(seen) < Self.pageSeenInterval { return }
            append(ExtensionEvents(lastPageSeen: date))
        }
    }

    @discardableResult
    func append(_ new: ExtensionEvents) -> Bool {
        do {
            try store.appendEvents(new)
            return true
        } catch {
            Self.log.error("events not saved: \(String(describing: type(of: error)), privacy: .public)")
            return false
        }
    }

    // AppState with the choices made in Safari's Prefill sheet and CloudKit-synced pins/mutes.
    func currentState() -> AppState? {
        guard var state = appState()?.folding(events()) else { return nil }
        if let copy = try? cloudCopy?.read() {
            for pin in copy.pins where state.pinnedValue(pin.kind, on: pin.host) == nil {
                state = state.pinning(pin.valueID, kind: pin.kind, host: pin.host)
            }
            for site in copy.mutedSites where !state.isMuted(site) {
                state = state.muting(site, isMuted: true)
            }
        }
        return state
    }

    func appState() -> AppState? {
        do {
            return try store.readAppState()
        } catch {
            Self.log.error("app state unreadable: \(String(describing: type(of: error)), privacy: .public)")
            return nil
        }
    }

    // Events are expendable history: a damaged item reads as empty rather than blocking.
    func events() -> ExtensionEvents {
        (try? store.readEvents()) ?? ExtensionEvents()
    }

    func syncRequest(
        _ state: AppState, link: CardLink, page: PageSignal,
        additions: [ContactValue] = [], newUsage: [UsageEvent] = []
    ) -> CardSyncRequest {
        let cloudUsage = (try? cloudCopy?.read().usage) ?? []
        return CardSyncRequest(
            cardIdentifier: link.contactIdentifier, known: state.values, additions: additions,
            usage: cloudUsage + events().usage + newUsage, pins: state.pins, page: page
        )
    }
}
