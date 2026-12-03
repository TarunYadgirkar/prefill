import Foundation
@testable import PrefillKit
import Testing

struct CloudMergedGatewayTests {
    private static let pronouns = CustomField(label: "Pronouns", value: "they/them", matchWords: [])
    private static let school = CustomField(label: "School", value: "UC Berkeley", matchWords: [])

    // Prefill's contact holds School; the copy also keeps Pronouns, from the other device.
    private struct Setup {
        let fake: FakeGateway
        let gateway: CloudMergedGateway
        let file: CloudCardCopyFile
    }

    private func setUp() throws -> Setup {
        let fake = FakeGateway(card: Alex.card.replacingCustomFields(with: [Self.school]))
        let file = CloudCardCopyFile(
            directory: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        )
        var copy = CloudCardCopy()
        let name = CloudCardCopy.recordName(.field(Self.pronouns))
        copy.merge([name: .init(body: .field(Self.pronouns), modifiedAt: .now)])
        try file.write(copy)
        return Setup(fake: fake, gateway: CloudMergedGateway(inner: fake, file: file) { _ in }, file: file)
    }

    @Test func aReadAddsWhatOnlyTheCopyKeeps() throws {
        let gateway = try setUp().gateway
        #expect(try gateway.fetchCard(identifier: "alex-card").customFields == [Self.school, Self.pronouns])
    }

    @Test func aSaveWritesTheContactAgainstWhatItHoldsAndLeavesCopyOnlyFieldsOut() throws {
        let setup = try setUp()
        let (fake, gateway) = (setup.fake, setup.gateway)
        let basis = try gateway.fetchCard(identifier: "alex-card")
        let extra = CardEntry(label: "home", payload: .email("alex.new@example.com"))
        let target = basis.replacing(.email, with: basis.emails + [extra])
        #expect(try gateway.save(target, basis: basis, transactionAuthor: "test") == .saved)
        #expect(fake.card.customFields == [Self.school])
        #expect(fake.card.emails.last == extra)
    }

    @Test func dropsAreStillRefusedAgainstTheMergedCard() throws {
        let gateway = try setUp().gateway
        let basis = try gateway.fetchCard(identifier: "alex-card")
        let target = basis.replacing(.email, with: Array(basis.emails.dropFirst()))
        #expect(throws: CardWriteFailure.other) { try gateway.save(target, basis: basis, transactionAuthor: "test") }
    }

    @Test func deletingACopyOnlyFieldInTheAppMarksItDeleted() throws {
        let setup = try setUp()
        let (fake, gateway, file) = (setup.fake, setup.gateway, setup.file)
        let basis = try gateway.fetchCard(identifier: "alex-card")
        let target = basis.replacingCustomFields(with: [Self.school])
        _ = try gateway.save(target, basis: basis, scope: .personEdit, transactionAuthor: "test")
        #expect(fake.card.customFields == [Self.school])
        #expect(try file.read().entries[CloudCardCopy.recordName(.field(Self.pronouns))]?.body == nil)
        #expect(try gateway.fetchCard(identifier: "alex-card").customFields == [Self.school])
    }

    @Test func aFieldDeletedFromTheContactIsNotAddedBackFromTheCopy() throws {
        let gateway = try setUp().gateway
        let basis = try gateway.fetchCard(identifier: "alex-card")
        #expect(basis.customFields.contains(Self.school))
        let target = basis.replacingCustomFields(with: [Self.pronouns])
        let result = try gateway.save(target, basis: basis, scope: .personEdit, transactionAuthor: "test")
        #expect(result == .saved)
        let after = try gateway.fetchCard(identifier: "alex-card")
        #expect(after.customFields == [Self.pronouns])
    }

    @Test func meCardReadOnlySavesToCloudCopyWithoutMutatingInnerCard() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = CloudCardCopyFile(directory: directory)
        let inner = FakeGateway(card: Alex.card)
        let gateway = CloudMergedGateway(inner: inner, file: file, meCardReadOnly: true) { _ in }
        let github = CardEntry(label: "GitHub", payload: .link("https://github.com/alex"))

        let fetched = try gateway.fetchCard(identifier: Alex.card.identifier)
        let target = fetched
            .replacingCustomFields(with: [Self.pronouns])
            .replacing(.link, with: fetched.links + [github])
        let result = try gateway.save(target, basis: fetched, scope: .personEdit, transactionAuthor: "test")
        #expect(result == .saved)
        #expect(inner.card.customFields.isEmpty)
        #expect(inner.card.links == Alex.card.links)
        #expect(try gateway.fetchCard(identifier: Alex.card.identifier).customFields == [Self.pronouns])
        #expect(try gateway.fetchCard(identifier: Alex.card.identifier).links.contains(github))
    }

    @Test func messageRouterReadsCloudCopyPinsAndAnswersPageBootstrap() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = InMemoryStore()
        let link = CardLink(
            contactIdentifier: Alex.card.identifier, containerIdentifier: nil,
            linkedIdentifiers: [Alex.card.identifier], original: Alex.card, snapshotAt: .now
        )
        try store.writeAppState(AppState(cardLink: link))
        let file = CloudCardCopyFile(directory: directory)
        let github = CardEntry(label: "GitHub", payload: .link("https://github.com/alex"))
        _ = file.update { copy in
            _ = copy.savePrefillValues(
                target: Alex.card
                    .replacing(.link, with: [github])
                    .replacingCustomFields(with: [Self.pronouns]),
                meCard: Alex.card,
                allowDelete: false,
                now: .now
            )
        }
        let gateway = CloudMergedGateway(inner: FakeGateway(card: Alex.card), file: file, meCardReadOnly: true)
        let router = MessageRouter(store: store, gateway: gateway, cloudCopy: file)
        let response = router.route([
            "type": "pageBootstrap",
            "host": "jobs.example.com",
            "contactFields": [["kind": "email"]],
            "linkTypes": ["github"],
            "customFields": [["text": "Pronouns"]]
        ])
        guard case .pageBootstrap(let result) = response else {
            Issue.record("expected pageBootstrap response")
            return
        }
        #expect(!result.contact.emails.isEmpty)
        #expect(result.links.links.map(\.url).contains("https://github.com/alex"))
        #expect(result.custom.fields.first?.values.map(\.value) == ["they/them"])
    }

    // A minimal card keeps its emails on Prefill's contact, which the Me-card-only read skips.
    @Test func meCardReadOnlyAdoptsPrefillContactValuesOnce() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = CloudCardCopyFile(directory: directory)
        let meCard = Alex.card.replacing(.email, with: []).replacing(.address, with: [])
        let inner = SplitCardGateway(meCard: meCard, full: Alex.card)
        let gateway = CloudMergedGateway(inner: inner, file: file, meCardReadOnly: true)

        let fetched = try gateway.fetchCard(identifier: Alex.card.identifier)
        #expect(Set(fetched.emails.map(\.key)) == Set(Alex.card.emails.map(\.key)))
        #expect(Set(fetched.addresses.map(\.key)) == Set(Alex.card.addresses.map(\.key)))

        let kept = Array(fetched.emails.dropFirst())
        let result = try gateway.save(
            fetched.replacing(.email, with: kept), basis: fetched, scope: .personEdit, transactionAuthor: "test"
        )
        #expect(result == .saved)
        let after = try gateway.fetchCard(identifier: Alex.card.identifier)
        #expect(after.emails.map(\.key).sorted() == kept.map(\.key).sorted())
    }
}

// Prefill's contact split from the Me card, as CNContactStoreGateway reads them.
private final class SplitCardGateway: ContactsGateway, MeCardOnlyReading {
    let meCard: CardRecord
    let full: FakeGateway

    init(meCard: CardRecord, full: CardRecord) {
        self.meCard = meCard
        self.full = FakeGateway(card: full)
    }

    func fetchMeCardOnly(identifier: String) throws(CardWriteFailure) -> CardRecord { meCard }
    func fetchCard(identifier: String) throws(CardWriteFailure) -> CardRecord {
        try full.fetchCard(identifier: identifier)
    }
    func save(
        _ target: CardRecord, basis: CardRecord, scope: CardSaveScope, transactionAuthor: String
    ) throws(CardWriteFailure) -> CardSaveResult {
        try full.save(target, basis: basis, scope: scope, transactionAuthor: transactionAuthor)
    }
    func placement(identifier: String) throws(CardWriteFailure) -> CardPlacement { CardPlacement(onCard: []) }
    func moveOffCard(_ chosen: [CardExtra], identifier: String) throws(CardWriteFailure) {}
    func moveOntoCard(_ chosen: [CardExtra]?, identifier: String, leavingMinimal: Bool) throws(CardWriteFailure) {}
}
