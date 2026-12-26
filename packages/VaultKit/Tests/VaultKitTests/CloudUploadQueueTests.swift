import Foundation
import Testing
@testable import VaultKit

private func tempStore(_ name: String) throws -> VaultStore {
    let dir = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return VaultStore(directory: dir)
}

private func application(_ index: Int, step: Int = 1) -> SubmittedApplication {
    SubmittedApplication(
        id: "id-\(index)", submittedAt: "2026-11-\(String(format: "%02d", 1 + index % 28))T00:00:0\(step)Z",
        host: "jobs\(index).example.com", path: "/apply", title: "Job \(index)",
        answers: (0..<step * 4).map { SubmittedFieldAnswer(question: "Question \($0)?", answer: "Answer \($0)") }
    )
}

private func payload(_ app: SubmittedApplication) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    return try encoder.encode(app)
}

private let vaultName = CloudSyncLedger.vaultName

// iCloud as VaultCloudSync sees it: a save without the record's change tag conflicts when the record exists.
private struct FakeCloud {
    var records: [String: Data] = [:]
    var tags: [String: Int] = [:]
    var sends = 0
    var sentNames: [String] = []

    enum Outcome { case saved, conflict(Data) }

    mutating func save(_ name: String, _ data: Data, knownTag: Int?) -> Outcome {
        sends += 1
        sentNames.append(name)
        if let current = records[name], knownTag != tags[name] { return .conflict(current) }
        records[name] = data
        tags[name, default: 0] += 1
        return .saved
    }
}

private struct Outgoing {
    var name: String
    var data: Data
}

// One launch of the sync code, run the way VaultCloudSync runs it.
private struct PhoneLaunch {
    let store: VaultStore
    var ledger: CloudSyncLedger
    // serverRecords lives in memory only.
    var known: [String: Int] = [:]
    var queue: [String] = []

    init(_ store: VaultStore) async {
        self.store = store
        ledger = await store.loadCloudLedger() ?? .afterUpdate()
    }

    // False when the launch is cut short after `stopAfterPages` pages.
    mutating func fetchAll(_ cloud: FakeCloud, stopAfterPages: Int? = nil) async throws -> Bool {
        guard ledger.mayLackApplications else { return true }
        let names = cloud.records.keys.filter { $0.hasPrefix("app-") }.sorted()
        let pages = stride(from: 0, to: names.count, by: 400).map { Array(names[$0..<min($0 + 400, names.count)]) }
        for (index, page) in pages.enumerated() {
            if let stop = stopAfterPages, index >= stop { return false }
            let results = try await store.mergeRemoteApplications(page.compactMap { cloud.records[$0] })
            for (name, result) in zip(page, results) {
                ledger.confirm(name, hash: try result.get())
                known[name] = cloud.tags[name]
            }
            try await store.saveCloudLedger(ledger)
        }
        ledger.fetchedAllApplications()
        try await store.saveCloudLedger(ledger)
        return true
    }

    mutating func requeue() async throws {
        let changes = ledger.changes(for: await store.cloudItems())
        let noted = ledger
        ledger.noteQueue(changes)
        if ledger != noted { try await store.saveCloudLedger(ledger) }
        queue = (queue + changes.saves.filter { !queue.contains($0) })
            .enumerated().sorted { (ledger.sendRank($0.element), $0.offset) < (ledger.sendRank($1.element), $1.offset) }
            .map(\.element)
    }

    mutating func nextBatch(_ cloud: FakeCloud) async throws -> [Outgoing] {
        let applications = try await store.applicationPayloads()
        var batch: [Outgoing] = []
        var done: [String] = []
        for name in queue where batch.count < 50 {
            let data = name == vaultName
                ? try await store.vaultUpload(replacing: known[name].flatMap { _ in cloud.records[name] })?.payload
                : applications[name]
            // Queued before iCloud was found to hold it already.
            guard let data, !ledger.holds(name, hash: VaultStore.sha256(data)) else {
                done.append(name)
                continue
            }
            batch.append(Outgoing(name: name, data: data))
        }
        queue.removeAll { name in done.contains(name) || batch.contains { $0.name == name } }
        return batch
    }

    mutating func send(_ batch: [Outgoing], to cloud: inout FakeCloud) async throws {
        var conflicts: [Outgoing] = []
        for item in batch {
            switch cloud.save(item.name, item.data, knownTag: known[item.name]) {
            case .saved:
                ledger.confirm(item.name, hash: VaultStore.sha256(item.data))
                known[item.name] = cloud.tags[item.name]
            case .conflict(let server):
                conflicts.append(Outgoing(name: item.name, data: server))
            }
        }
        for item in conflicts where item.name == vaultName {
            let merge = try await store.mergeVaultFromCloud(item.data, isTakenIn: ledger.hasTakenIn(vault: item.data))
            ledger.tookInVault(item.data, createdAt: nil)
            ledger.confirm(item.name, hash: merge.coveredHash)
        }
        let apps = conflicts.filter { $0.name != vaultName }
        for (item, result) in zip(apps, try await store.mergeRemoteApplications(apps.map(\.data))) {
            ledger.confirm(item.name, hash: try result.get())
        }
        for item in conflicts {
            known[item.name] = cloud.tags[item.name]
            if !ledger.isSure(of: item.name) { queue.append(item.name) }
        }
        try await store.saveCloudLedger(ledger)
    }
}

private func launch(_ store: VaultStore, _ cloud: inout FakeCloud, stopAfterPages: Int? = nil) async throws -> Bool {
    var phone = await PhoneLaunch(store)
    guard try await phone.fetchAll(cloud, stopAfterPages: stopAfterPages) else { return false }
    try await phone.requeue()
    while !phone.queue.isEmpty {
        let batch = try await phone.nextBatch(cloud)
        if batch.isEmpty { break }
        try await phone.send(batch, to: &cloud)
        try await phone.requeue()
    }
    return true
}

@Suite("Uploading a long queue")
struct CloudUploadQueueTests {
    private func addresses() -> [AddressEntry] {
        [
            AddressEntry(id: "A-FULL", street: "1 Main St", city: "San Ramon", state: "CA", postalCode: "94583"),
            AddressEntry(id: "B-LINE", street: "1 Main St"),
            AddressEntry(id: "C-MIXED", street: "1 Main St", city: "Berkeley", state: "CA")
        ]
    }

    private func describe(_ result: Result<String?, any Error>) -> String {
        switch result {
        case .success(let hash): hash ?? "unsure"
        case .failure: "failed"
        }
    }

    @Test("Merging iCloud's copies in one batch gives what merging them one at a time gives")
    func batchMatchesSingle() async throws {
        let one = try tempStore("single")
        let many = try tempStore("batch")
        // Steps here: 2 for some, 1 for the rest. iCloud has 1 for some, 3 for others.
        let local = (0..<30).map { application($0, step: $0 % 3 == 0 ? 2 : 1) } + [
            SubmittedApplication(id: "clash", host: "here.example.com", path: "/", title: "Here")
        ]
        try await one.saveApplications(local)
        try await many.saveApplications(local)
        let incoming = try (0..<40).map { try payload(application($0, step: $0 % 5 == 0 ? 3 : 1)) } + [
            try payload(SubmittedApplication(id: "clash", host: "there.example.com", path: "/", title: "There")),
            Data("not json".utf8)
        ]
        var singles: [String] = []
        for data in incoming {
            do {
                singles.append(try await one.mergeRemoteApplication(data) ?? "unsure")
            } catch {
                singles.append("failed")
            }
        }
        let batch = try await many.mergeRemoteApplications(incoming).map(describe)
        #expect(batch == singles)
        #expect(batch.last == "failed")
        #expect(batch.contains("unsure"))
        let oneHosts = await one.loadApplications().map { "\($0.host) \($0.submittedAt) \($0.answers.map(\.question))" }.sorted()
        let manyHosts = await many.loadApplications().map { "\($0.host) \($0.submittedAt) \($0.answers.map(\.question))" }.sorted()
        #expect(manyHosts == oneHosts)
        #expect(oneHosts.count == 42)
        // Only the moved local copy gets a new id; the rest keep theirs.
        let oneIDs = Set(await one.loadApplications().map(\.id).filter { $0.hasPrefix("id-") || $0 == "clash" })
        #expect(Set(await many.loadApplications().map(\.id).filter { $0.hasPrefix("id-") || $0 == "clash" }) == oneIDs)
    }

    @Test("An unreadable list here is set aside for a batch, as for one record, and kept for nothing readable")
    func batchUndecodableFile() async throws {
        let store = try tempStore("batch-undecodable")
        try Data("{".utf8).write(to: await store.applicationsURL)
        let bad = try await store.mergeRemoteApplications([Data("[]".utf8)])
        #expect(bad.map(describe) == ["failed"])
        #expect(await store.hasUndecodableFiles())
        let good = try await store.mergeRemoteApplications([try payload(application(1)), Data("x".utf8)])
        #expect(good.map(describe).last == "failed")
        #expect(good.map(describe).first != "failed")
        #expect(await store.loadApplications().map(\.id) == ["id-1"])
        let names = try FileManager.default.contentsOfDirectory(atPath: store.directory.path(percentEncoded: false))
        #expect(names.contains { $0.hasPrefix("applications-v2.unreadable-") })
    }

    @Test("50 conflicts against 731 saved applications merge in well under a few seconds")
    func batchIsFast() async throws {
        let store = try tempStore("fast")
        try await store.saveApplications((0..<731).map { application($0) })
        let incoming = try (0..<50).map { try payload(application($0, step: 2)) }
        let elapsed = try await ContinuousClock().measure { _ = try await store.mergeRemoteApplications(incoming) }
        #expect(elapsed < .seconds(5))
    }

    @Test("Sends the vault and never-confirmed records first")
    func sendOrder() {
        var ledger = CloudSyncLedger()
        ledger.confirm("app-old", hash: "h")
        ledger.confirm("app-unsure", hash: nil)
        #expect(ledger.sendRank(vaultName) == 0)
        #expect(ledger.sendRank("app-new") == 1)
        #expect(ledger.sendRank("app-old") == 2)
        #expect(ledger.sendRank("app-unsure") == 2)
    }

    @Test("Says uploads are stuck after three failed sends in a row or a day of waiting, and clears when done")
    func stuckNotice() throws {
        var ledger = CloudSyncLedger()
        let start = Date(timeIntervalSince1970: 1_000_000)
        let waiting = CloudSyncLedger.Changes(saves: ["app-1"])
        ledger.noteQueue(waiting, now: start)
        #expect(!ledger.areUploadsStuck(now: start.addingTimeInterval(23 * 3600)))
        #expect(ledger.areUploadsStuck(now: start.addingTimeInterval(25 * 3600)))
        ledger.noteQueue(CloudSyncLedger.Changes(), now: start)
        #expect(!ledger.areUploadsStuck(now: start.addingTimeInterval(25 * 3600)))

        for _ in 0..<2 { ledger.noteSent(saved: false, failed: true) }
        #expect(!ledger.areUploadsStuck(now: start))
        ledger.noteSent(saved: false, failed: false)
        ledger.noteSent(saved: false, failed: true)
        #expect(ledger.areUploadsStuck(now: start))
        ledger.noteSent(saved: true, failed: true)
        #expect(!ledger.areUploadsStuck(now: start))
        // Nothing left to send clears it too, such as when the rest turned out to be in iCloud already.
        for _ in 0..<3 { ledger.noteSent(saved: false, failed: true) }
        #expect(ledger.areUploadsStuck(now: start))
        ledger.noteQueue(CloudSyncLedger.Changes(), now: start)
        #expect(!ledger.areUploadsStuck(now: start))

        // Kept across launches.
        ledger.noteQueue(waiting, now: start)
        let saved = try JSONDecoder().decode(CloudSyncLedger.self, from: try JSONEncoder().encode(ledger))
        #expect(saved.areUploadsStuck(now: start.addingTimeInterval(25 * 3600)))
        // Ledgers saved by the version before this one still load.
        #expect(try JSONDecoder().decode(CloudSyncLedger.self, from: Data(#"{"zones":[],"confirmed":{}}"#.utf8)) == CloudSyncLedger())
    }

    @Test("A save turned down for now, such as with iCloud full, is still sent on the retry")
    func turnedDownIsRetried() {
        var ledger = CloudSyncLedger()
        ledger.confirm("app-old", hash: "h")
        var items = CloudItems()
        items.present = ["app-old": "h", "app-new": "n"]
        #expect(ledger.response(to: .other, saving: "app-new") == .wait)
        ledger.noteSent(saved: false, failed: true)
        #expect(ledger.changes(for: items).saves == ["app-new"])
        #expect(CloudSyncLedger.retryDelay(afterSeconds: 346) == .seconds(346))
        #expect(CloudSyncLedger.retryDelay(afterSeconds: nil) == .seconds(60))
        #expect(CloudSyncLedger.retryDelay(afterSeconds: 2) == .seconds(30))
        #expect(CloudSyncLedger.retryDelay(afterSeconds: 86_400) == .seconds(900))
    }

    @Test("Two deleted addresses stay deleted on both devices when the vault finally uploads")
    func deletedAddressesWin() async throws {
        let mac = try tempStore("addr-mac")
        let phone = try tempStore("addr-phone")
        var base = VaultDocument.empty()
        base.identity.addresses = addresses()
        try await mac.saveVault(base)
        try await phone.saveVault(base)
        let server = try #require(try await mac.vaultUpload(replacing: nil)).payload

        let before = await phone.loadVault()
        var edited = before
        edited.identity.addresses.removeAll { $0.id != "A-FULL" }
        try await phone.saveUserEdit(edited, previous: before)

        // After a relaunch the phone doesn't know iCloud's copy, so its save conflicts with the Mac's three addresses.
        let merge = try await phone.mergeVaultFromCloud(server)
        #expect(merge.outcome != .unreadable)
        #expect(await phone.loadVault().identity.addresses.map(\.id) == ["A-FULL"])
        let sent = try #require(try await phone.vaultUpload(replacing: server)).payload
        #expect(try JSONDecoder().decode(VaultDocument.self, from: sent).identity.addresses.map(\.id) == ["A-FULL"])

        _ = try await mac.mergeVaultFromCloud(sent)
        #expect(await mac.loadVault().identity.addresses.map(\.id) == ["A-FULL"])
        // The Mac's next upload doesn't bring them back on the phone.
        let back = try #require(try await mac.vaultUpload(replacing: sent)).payload
        _ = try await phone.mergeVaultFromCloud(back)
        #expect(await phone.loadVault().identity.addresses.map(\.id) == ["A-FULL"])
    }

    private func step2(_ app: SubmittedApplication, in range: Range<Int>) -> SubmittedApplication {
        let index = Int(app.id.dropFirst(3)) ?? -1
        return range.contains(index) ? application(index, step: 2) : app
    }

    // The Mac uploaded 709 applications and the vault. Five of them have a later step on the phone, three a later
    // step in iCloud. The phone also has 22 of its own and deleted two addresses. Returns the phone's own.
    private func seed(mac: VaultStore, phone: VaultStore, cloud: inout FakeCloud) async throws -> [SubmittedApplication] {
        var base = VaultDocument.empty()
        base.identity.addresses = addresses()
        try await mac.saveVault(base)
        try await phone.saveVault(base)
        let shared = (0..<709).map { application($0) }
        try await mac.saveApplications(shared.map { step2($0, in: 700..<703) })
        for (name, data) in try await mac.applicationPayloads() { _ = cloud.save(name, data, knownTag: nil) }
        _ = cloud.save(vaultName, try #require(try await mac.vaultUpload(replacing: nil)).payload, knownTag: nil)

        let phoneOnly = (1000..<1022).map { application($0) }
        try await phone.saveApplications(shared.map { step2($0, in: 0..<5) } + phoneOnly)
        let before = await phone.loadVault()
        var edited = before
        edited.identity.addresses.removeAll { $0.id != "A-FULL" }
        try await phone.saveUserEdit(edited, previous: before)
        // Synced by a version without a ledger.
        try? FileManager.default.removeItem(at: phone.cloudLedgerURL)
        return phoneOnly
    }

    @Test("700 records iCloud has, 22 only here and a deleted address all settle, across a launch cut short")
    func longQueueSettles() async throws {
        let phone = try tempStore("queue-phone")
        let mac = try tempStore("queue-mac")
        var cloud = FakeCloud()
        let phoneOnly = try await seed(mac: mac, phone: phone, cloud: &cloud)
        let seeded = cloud.sends

        // The first launch is closed after one page of the full fetch; the second finishes.
        #expect(try await launch(phone, &cloud, stopAfterPages: 1) == false)
        let afterFirst = try #require(await phone.loadCloudLedger())
        #expect(afterFirst.mayLackApplications)
        #expect(cloud.sends == seeded)
        #expect(try await launch(phone, &cloud))

        let sent = cloud.sentNames.dropFirst(seeded)
        // Only the vault, the 22, the 5 newer here and nothing already in iCloud unchanged.
        #expect(Set(sent).count == 1 + 22 + 5)
        #expect(sent.first == vaultName)
        #expect(Set(sent.dropFirst().prefix(22)) == Set(phoneOnly.map { CloudSyncLedger.applicationName($0.id) }))
        for app in phoneOnly { #expect(cloud.records[CloudSyncLedger.applicationName(app.id)] != nil) }
        let cloudVault = try JSONDecoder().decode(VaultDocument.self, from: try #require(cloud.records[vaultName]))
        #expect(cloudVault.identity.addresses.map(\.id) == ["A-FULL"])

        // The phone keeps iCloud's later steps, and nothing is queued after a third launch.
        let apps = await phone.loadApplications()
        #expect(apps.count == 731)
        for index in 700..<703 { #expect(apps.first { $0.id == "id-\(index)" }?.answers.count == 8) }
        let settled = cloud.sends
        #expect(try await launch(phone, &cloud))
        #expect(cloud.sends == settled)
        let ledger = try #require(await phone.loadCloudLedger())
        #expect(ledger.changes(for: await phone.cloudItems()).saves.isEmpty)
        #expect(!ledger.areUploadsStuck(now: .now.addingTimeInterval(48 * 3600)))

        try await macTakesIn(cloud, mac)
    }

    private func macTakesIn(_ cloud: FakeCloud, _ mac: VaultStore) async throws {
        let results = try await mac.mergeRemoteApplications(cloud.records.filter { $0.key.hasPrefix("app-") }.map(\.value))
        #expect(results.allSatisfy { (try? $0.get()) != nil })
        _ = try await mac.mergeVaultFromCloud(try #require(cloud.records[vaultName]))
        #expect(await mac.loadApplications().count == 731)
        #expect(await mac.loadVault().identity.addresses.map(\.id) == ["A-FULL"])
        for index in 0..<5 { #expect(await mac.loadApplications().first { $0.id == "id-\(index)" }?.answers.count == 8) }
    }
}
