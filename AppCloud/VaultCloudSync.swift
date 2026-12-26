// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable file_length cyclomatic_complexity type_body_length
import CloudKit
import Foundation
import VaultKit

// Syncs VaultV2 (vault JSON + Resume PDF CKAssets) and ApplicationsV2 zones in private iCloud
// (iCloud.com.tarunyadgirkar.prefill) using CKSyncEngine. Uses field-level merge so concurrent
// Mac and iPhone edits never clobber each other. What to send, when to pause and when to fetch everything
// again is decided by CloudSyncLedger.
public actor VaultCloudSync: CKSyncEngineDelegate {
    public static let containerID = "iCloud.com.tarunyadgirkar.prefill"
    public static let vaultZoneID = zoneID(.vault)
    public static let appsZoneID = zoneID(.applications)
    private static let maxBatch = 50

    private let store: VaultStore
    private var ledger = CloudSyncLedger()
    // nil while syncing is off or paused. Events from any other engine are leftovers and are ignored.
    private var engine: CKSyncEngine?
    private var isStarting = false
    private var isDeleting = false
    private var cloudNeedsUpdate = false
    // Last record iCloud returned per ID; saving a fresh CKRecord over one that exists fails with serverRecordChanged.
    private var serverRecords: [CKRecord.ID: CKRecord] = [:]
    private var sentHashes: [CKRecord.ID: String] = [:]
    private var onRemoteUpdate: (@Sendable () async -> Void)?
    private var shownNotice: CloudNotice?
    // Saves iCloud turned down for now, such as with storage full, are left out of the engine's queue until this runs.
    private var retry: Task<Void, Never>?

    public init(store: VaultStore, onRemoteUpdate: (@Sendable () async -> Void)? = nil) {
        self.store = store
        self.onRemoteUpdate = onRemoteUpdate
    }

    public var notice: CloudNotice? {
        ledger.pause.map { .paused($0) } ?? (cloudNeedsUpdate ? .needsUpdate : ledger.areUploadsStuck() ? .uploadsStuck : nil)
    }

    // MARK: Starting and sending

    public func start() async {
        guard engine == nil, !isStarting, !isDeleting else { return }
        isStarting = true
        defer { isStarting = false }
        guard await store.canReadCloudLedger() else { return }
        let saved = await store.loadCloudLedger()
        // Without a ledger, a saved state comes from an older version.
        let isUpdated = saved == nil && FileManager.default.fileExists(atPath: store.cloudStateURL.path(percentEncoded: false))
        ledger = saved ?? (isUpdated ? .afterUpdate() : CloudSyncLedger())
        if ledger.pause != nil { await checkAccount() }
        let items = await store.cloudItems()
        guard !isDeleting else { return }
        guard ledger.pause == nil else {
            await onRemoteUpdate?()
            return
        }

        var state = (try? Data(contentsOf: store.cloudStateURL)).flatMap {
            try? JSONDecoder().decode(CKSyncEngine.State.Serialization.self, from: $0)
        }
        if ledger.needsFullFetch(items) { state = nil }
        let config = CKSyncEngine.Configuration(
            database: container.privateCloudDatabase, stateSerialization: state, delegate: self
        )
        let syncEngine = CKSyncEngine(config)
        engine = syncEngine
        // The zones exist unless the older version was still waiting to make them.
        for case .saveZone(let zone) in syncEngine.state.pendingDatabaseChanges { setZone(zone.zoneID, exists: false) }
        // Saved even when nothing syncs yet, so that the next launch doesn't take this for an older version's state.
        if saved == nil { try? await store.saveCloudLedger(ledger) }
        isStarting = false
        try? await syncEngine.fetchChanges()
        if ledger.mayLackApplications { await fetchAllApplications(syncEngine) }
        await queueChanges()
    }

    // Asks for the zone directly: starting the engine without its state would also hide a deleted zone or another account.
    private func fetchAllApplications(_ syncEngine: CKSyncEngine) async {
        var token: CKServerChangeToken?
        var isMore = true
        while isMore {
            guard let page = try? await container.privateCloudDatabase.recordZoneChanges(inZoneWith: Self.appsZoneID, since: token) else { return }
            var records: [CKRecord] = []
            for result in page.modificationResultsByID.values {
                guard let record = try? result.get().record else { return }
                records.append(record)
            }
            guard isCurrent(syncEngine), await receive(records).count == records.count, isCurrent(syncEngine) else { return }
            // A launch cut short keeps what was taken in, so it isn't sent back again.
            try? await store.saveCloudLedger(ledger)
            token = page.changeToken
            isMore = page.moreComing
        }
        guard isCurrent(syncEngine) else { return }
        ledger.fetchedAllApplications()
        try? await store.saveCloudLedger(ledger)
        await onRemoteUpdate?()
    }

    // Sends whatever iCloud hasn't confirmed: edits, applications, resumes and deleted resumes.
    public func pushChanges() async {
        guard let engine else { return await start() }
        // Coming back to the app is when a full iCloud has most likely been sorted out.
        if retry != nil { return await retryWaiting(engine) }
        await queueChanges()
    }

    private func scheduleRetry(after seconds: Double?, _ syncEngine: CKSyncEngine) {
        retry?.cancel()
        let delay = CloudSyncLedger.retryDelay(afterSeconds: seconds)
        retry = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            await self?.retryWaiting(syncEngine)
        }
    }

    private func retryWaiting(_ syncEngine: CKSyncEngine) async {
        retry?.cancel()
        retry = nil
        guard isCurrent(syncEngine) else { return }
        await queueChanges()
        try? await syncEngine.sendChanges()
    }

    private func queueChanges(onlySaving names: Set<String>? = nil) async {
        let items = await store.cloudItems()
        guard let engine else { return }
        var changes = ledger.changes(for: items)
        let noted = ledger
        ledger.noteQueue(changes)
        if ledger != noted { try? await store.saveCloudLedger(ledger) }
        await showNoticeIfChanged()
        if let names {
            changes.saves.removeAll { !names.contains($0) }
            changes.deletes = []
        }
        guard !changes.saves.isEmpty || !changes.deletes.isEmpty else { return }
        engine.state.add(pendingDatabaseChanges: changes.newZones.map { .saveZone(CKRecordZone(zoneID: Self.zoneID($0))) })
        engine.state.add(pendingRecordZoneChanges: changes.saves.map { .saveRecord(Self.recordID($0)) }
            + changes.deletes.map { .deleteRecord(Self.recordID($0)) })
    }

    public func nextRecordZoneChangeBatch(
        _ context: CKSyncEngine.SendChangesContext,
        syncEngine: CKSyncEngine
    ) async -> CKSyncEngine.RecordZoneChangeBatch? {
        guard isCurrent(syncEngine) else { return nil }
        let pending = syncEngine.state.pendingRecordZoneChanges.filter { context.options.scope.contains($0) }
            .enumerated().sorted { (sendRank($0.element), $0.offset) < (sendRank($1.element), $1.offset) }.map(\.element)
        let applications = (try? await store.applicationPayloads()) ?? [:]
        var batch: [CKSyncEngine.PendingRecordZoneChange] = []
        // Left in the list, these would be asked for forever. The ledger queues them again once they can be sent.
        var unsendable: [CKSyncEngine.PendingRecordZoneChange] = []
        var records: [CKRecord.ID: CKRecord] = [:]
        for change in pending where batch.count < Self.maxBatch {
            if case .saveRecord(let id) = change {
                guard let (record, hash) = await recordToSend(id, applications: applications),
                      // Queued before iCloud was found to hold it already, such as by an earlier launch.
                      !ledger.holds(id.recordName, hash: hash) else {
                    unsendable.append(change)
                    continue
                }
                records[id] = record
                sentHashes[id] = hash
            }
            batch.append(change)
        }
        guard isCurrent(syncEngine) else { return nil }
        if !unsendable.isEmpty { syncEngine.state.remove(pendingRecordZoneChanges: unsendable) }
        guard !batch.isEmpty else { return nil }
        let ready = records
        return await CKSyncEngine.RecordZoneChangeBatch(pendingChanges: batch) { ready[$0] }
    }

    private func sendRank(_ change: CKSyncEngine.PendingRecordZoneChange) -> Int {
        guard case .saveRecord(let id) = change else { return 2 }
        return ledger.sendRank(id.recordName)
    }

    private func recordToSend(_ id: CKRecord.ID, applications: [String: Data]) async -> (CKRecord, String)? {
        // A copy, so that serverRecords keeps what iCloud holds.
        func record(_ type: String) -> CKRecord {
            serverRecords[id]?.copy() as? CKRecord ?? CKRecord(recordType: type, recordID: id)
        }
        if id == Self.vaultRecordID {
            let known = serverRecords[id]?.encryptedValues["payload"] as? Data
            guard let upload = try? await store.vaultUpload(replacing: known) else { return nil }
            if upload.restoredItems { await onRemoteUpdate?() }
            let out = record("VaultItem")
            out.encryptedValues["payload"] = upload.payload
            return (out, upload.hash)
        }
        if let payload = applications[id.recordName] {
            let out = record("ApplicationItem")
            out.encryptedValues["payload"] = payload
            return (out, VaultStore.sha256(payload))
        }
        guard let sha = Self.resumeHash(id) else { return nil }
        let fileURL = await store.resumeFileURL(sha256: sha)
        guard FileManager.default.fileExists(atPath: fileURL.path(percentEncoded: false)) else { return nil }
        let out = record("ResumeAsset")
        out["pdf"] = CKAsset(fileURL: fileURL)
        return (out, sha)
    }

    // MARK: Events

    public func handleEvent(_ event: CKSyncEngine.Event, syncEngine: CKSyncEngine) async {
        guard isCurrent(syncEngine) else { return }
        switch event {
        case .stateUpdate(let update):
            if let data = try? JSONEncoder().encode(update.stateSerialization) {
                try? FileManager.default.createDirectory(at: store.directory, withIntermediateDirectories: true)
                try? data.write(to: store.cloudStateURL, options: .atomic)
            }
            return
        case .accountChange(let change):
            await handleAccountChange(change.changeType)
        case .fetchedDatabaseChanges(let changes):
            for deletion in changes.deletions {
                guard let zone = Self.zone(deletion.zoneID) else { continue }
                guard deletion.reason == .encryptedDataReset else { return await pause(.zoneDeleted) }
                lostKeys(to: zone)
            }
            for change in changes.modifications { setZone(change.zoneID, exists: true) }
            if !changes.deletions.isEmpty { await queueChanges() }
        case .sentDatabaseChanges(let sent):
            for zone in sent.savedZones { setZone(zone.zoneID, exists: true) }
        case .fetchedRecordZoneChanges(let changes):
            await handleFetched(changes, syncEngine: syncEngine)
        case .sentRecordZoneChanges(let sent):
            await handleSent(sent, syncEngine: syncEngine)
        default:
            return
        }
        guard isCurrent(syncEngine) else { return }
        try? await store.saveCloudLedger(ledger)
        await showNoticeIfChanged()
    }

    private func showNoticeIfChanged() async {
        guard notice != shownNotice else { return }
        shownNotice = notice
        await onRemoteUpdate?()
    }

    // The engine forgets its pending changes when the account changes, so everything is worked out again.
    private func handleAccountChange(_ change: CKSyncEngine.Event.AccountChange.ChangeType) async {
        serverRecords = [:]
        sentHashes = [:]
        let user: CKRecord.ID
        switch change {
        case .signOut(let previous):
            return ledger.signOut(of: previous.recordName)
        case .signIn(let current):
            user = current
        case .switchAccounts(let previous, let current):
            ledger.signOut(of: previous.recordName)
            user = current
        @unknown default:
            return
        }
        if ledger.signIn(as: user.recordName) { await queueChanges() } else { await pause(.accountChanged) }
    }

    private func handleFetched(_ changes: CKSyncEngine.Event.FetchedRecordZoneChanges, syncEngine: CKSyncEngine) async {
        for id in changes.deletions.map(\.recordID) where Self.zone(id.zoneID) != nil {
            // Prefill never deletes the vault record on its own, so its zone went.
            if id == Self.vaultRecordID { return await pause(.zoneDeleted) }
            serverRecords[id] = nil
            if Self.resumeHash(id) != nil { ledger.confirmDeleted(id.recordName) }
        }
        var records: [CKRecord] = []
        for record in changes.modifications.map(\.record) {
            // This device's own saves come back too.
            if let tag = record.recordChangeTag, tag == serverRecords[record.recordID]?.recordChangeTag { continue }
            if isReplaced(record) {
                await receive(records)
                return await pause(.zoneDeleted)
            }
            records.append(record)
        }
        guard isCurrent(syncEngine) else { return }
        await receive(records)
        if !changes.modifications.isEmpty { await onRemoteUpdate?() }
    }

    private func fetchLeftOutResumes(_ syncEngine: CKSyncEngine) async {
        let ids = ledger.leftOut(await store.cloudItems()).map(Self.recordID)
        guard !ids.isEmpty, let found = try? await container.privateCloudDatabase.records(for: ids) else { return }
        for case .success(let record) in found.values where isCurrent(syncEngine) { await receive(record) }
    }

    // Takes in iCloud's copies, applications all at once. Returns the ones taken in.
    @discardableResult
    private func receive(_ records: [CKRecord]) async -> Set<CKRecord.ID> {
        var out = Set<CKRecord.ID>()
        var applications: [CKRecord] = []
        // Delete All or a pause can run while this waits; nothing may be taken in after that.
        let started = engine
        func isStopped() -> Bool { engine == nil || engine !== started || ledger.pause != nil }
        for record in records {
            guard !isStopped() else { return out }
            if Self.zone(record.recordID.zoneID) == .applications {
                applications.append(record)
            } else if await receive(record) {
                out.insert(record.recordID)
            }
        }
        guard !applications.isEmpty, !isStopped() else { return out }
        let payloads = applications.map { $0.encryptedValues["payload"] as? Data ?? Data() }
        let results = (try? await store.mergeRemoteApplications(payloads)) ?? payloads.map { _ in .failure(CKError(.internalError)) }
        for (record, result) in zip(applications, results) {
            let id = record.recordID
            if case .success(let hash) = result {
                ledger.confirm(id.recordName, hash: hash)
                serverRecords[id] = record
                out.insert(id)
            } else {
                serverRecords[id] = nil
                ledger.confirm(id.recordName, hash: nil)
            }
        }
        return out
    }

    // Takes in iCloud's copy of a record. When that fails the record isn't kept, so the next save of it
    // conflicts instead of replacing iCloud's copy.
    @discardableResult
    private func receive(_ record: CKRecord) async -> Bool {
        let id = record.recordID
        guard Self.zone(id.zoneID) != nil else { return false }
        let payload = record.encryptedValues["payload"] as? Data
        do {
            if id == Self.vaultRecordID {
                cloudNeedsUpdate = payload.flatMap { try? JSONDecoder().decode(VaultDocument.self, from: $0) } == nil
                let isTakenIn = payload.map(ledger.hasTakenIn) ?? false
                let merge = try await store.mergeVaultFromCloud(payload ?? Data(), isTakenIn: isTakenIn)
                guard merge.outcome != .unreadable else { throw CKError(.internalError) }
                if let payload { ledger.tookInVault(payload, createdAt: record.creationDate) }
                let hadUnsentEdits = !ledger.holds(id.recordName, hash: merge.hashBefore) && merge.hashBefore != nil
                ledger.confirm(id.recordName, hash: hadUnsentEdits ? nil : merge.coveredHash)
                // Not awaited: the engine is waiting for this event to finish.
                if let engine { Task { await fetchLeftOutResumes(engine) } }
            } else if let sha = Self.resumeHash(id) {
                if let fileURL = (record["pdf"] as? CKAsset)?.fileURL { try await store.importResumeBlob(sha256: sha, from: fileURL) }
                ledger.confirm(id.recordName, hash: sha)
            } else {
                ledger.confirm(id.recordName, hash: try await store.mergeRemoteApplication(payload ?? Data()))
            }
            serverRecords[id] = record
            return true
        } catch {
            serverRecords[id] = nil
            ledger.confirm(id.recordName, hash: nil)
            return false
        }
    }

    private func confirmSaved(_ sent: CKSyncEngine.Event.SentRecordZoneChanges) async {
        for record in sent.savedRecords {
            serverRecords[record.recordID] = record
            ledger.confirm(record.recordID.recordName, hash: sentHashes.removeValue(forKey: record.recordID))
            if record.recordID == Self.vaultRecordID, let payload = record.encryptedValues["payload"] as? Data {
                ledger.tookInVault(payload, createdAt: record.creationDate)
                await store.vaultMatchedCloud()
            }
        }
    }

    private func handleSent(_ sent: CKSyncEngine.Event.SentRecordZoneChanges, syncEngine: CKSyncEngine) async {
        await confirmSaved(sent)
        for id in sent.deletedRecordIDs + sent.failedRecordDeletes.filter({ $0.value.code == .unknownItem }).keys {
            serverRecords[id] = nil
            ledger.confirmDeleted(id.recordName)
        }
        let reset = sent.failedRecordSaves.filter { $0.error.userInfo[CKErrorUserDidResetEncryptedDataKey] as? Bool == true }
        for zone in Set(reset.compactMap({ Self.zone($0.record.recordID.zoneID) })) { lostKeys(to: zone) }
        var conflicts: [CKRecord] = []
        var isWaiting = false
        var retryAfter: Double?
        for failure in sent.failedRecordSaves {
            guard isCurrent(syncEngine) else { return }
            let id = failure.record.recordID
            switch ledger.response(to: Self.saveFailure(failure.error), saving: id.recordName) {
            case .merge:
                guard let server = failure.error.serverRecord else { continue }
                if isReplaced(server) { return await pause(.zoneDeleted) }
                conflicts.append(server)
                continue
            case .resend:
                serverRecords[id] = nil
            case .createZone:
                serverRecords[id] = nil
                syncEngine.state.add(pendingDatabaseChanges: [.saveZone(CKRecordZone(zoneID: id.zoneID))])
            case .pause:
                return await pause(.zoneDeleted)
            case .wait:
                isWaiting = true
                retryAfter = max(retryAfter ?? 0, failure.error.retryAfterSeconds ?? 0)
                continue
            }
            syncEngine.state.add(pendingRecordZoneChanges: [.saveRecord(id)])
        }
        ledger.noteSent(saved: !sent.savedRecords.isEmpty, failed: isWaiting)
        if isWaiting { scheduleRetry(after: retryAfter, syncEngine) }
        guard await takeIn(conflicts, syncEngine: syncEngine) else { return }
        // An edit made while its record was on the way still has to go.
        await queueChanges(onlySaving: reset.isEmpty ? Set(sent.savedRecords.map(\.recordID.recordName)) : nil)
    }

    // False when the engine stopped meanwhile.
    private func takeIn(_ conflicts: [CKRecord], syncEngine: CKSyncEngine) async -> Bool {
        let merged = await receive(conflicts)
        guard isCurrent(syncEngine) else { return false }
        // Sent again only when iCloud's copy didn't already cover what is here.
        let resends = merged.filter { !ledger.isSure(of: $0.recordName) }
        if !resends.isEmpty { syncEngine.state.add(pendingRecordZoneChanges: resends.map { .saveRecord($0) }) }
        if !merged.isEmpty { await onRemoteUpdate?() }
        return true
    }

    private static func saveFailure(_ error: CKError) -> CloudSyncLedger.SaveFailure {
        switch error.code {
        case .serverRecordChanged: .changedOnServer
        case .unknownItem: .recordMissing
        case .zoneNotFound: .zoneMissing
        case .userDeletedZone: .zoneDeletedByUser
        default: .other
        }
    }

    // MARK: Pausing and deleting

    private func pause(_ reason: CloudSyncLedger.Pause) async {
        ledger.pause(reason)
        try? await store.saveCloudLedger(ledger)
        let stopped = engine
        dropEngine()
        // Not awaited: the engine is waiting for this event to finish.
        Task {
            await stopped?.cancelOperations()
            if reason == .zoneDeleted { await checkAccount() }
        }
        await onRemoteUpdate?()
    }

    // No engine reports account changes while syncing is paused.
    private func checkAccount() async {
        guard let user = try? await container.userRecordID(), engine == nil, !isDeleting else { return }
        _ = ledger.signIn(as: user.recordName)
        try? await store.saveCloudLedger(ledger)
    }

    private func dropEngine() {
        retry?.cancel()
        retry = nil
        engine = nil
        serverRecords = [:]
        sentHashes = [:]
    }

    // The user's answer to a pause: merge this device's data with what this iCloud account holds.
    public func syncThisDevice(answering notice: CloudNotice?) async {
        let user = try? await container.userRecordID()
        guard engine == nil, !isStarting, !isDeleting, case .paused(let answered) = notice else { return }
        let mayStart = ledger.restart(answering: answered, as: user?.recordName)
        if mayStart { try? FileManager.default.removeItem(at: store.cloudStateURL) }
        do { try await store.saveCloudLedger(ledger) } catch { return }
        if mayStart { await start() }
    }

    // v1 zones ("Applications", "Card") live in the same container and go too.
    private static let legacyZoneIDs = ["Applications", "Card"].map { CKRecordZone.ID(zoneName: $0) }

    // Stops syncing, deletes the zones, then what is on this device, and starts again with nothing. Throws, keeping
    // local data, unless iCloud confirms every zone is gone.
    // A signed-in account iCloud can't answer for right now may still hold a copy, so it counts as one.
    // While another account is signed in, only this device's data goes and syncing stays paused.
    @discardableResult
    public func deleteEverything(inCloud: Bool = true, deleteLocalData: @Sendable () async throws -> Void) async throws -> CloudDeletion {
        isDeleting = true
        defer { isDeleting = false }
        let stopped = engine
        dropEngine()
        await stopped?.cancelOperations()
        // Without a running engine the account may not have been compared yet, or the ledger not even loaded.
        if stopped == nil, let saved = await store.loadCloudLedger() { ledger = saved }
        let user = await Task { try await container.userRecordID().recordName }.result
        if let name = try? user.get() { _ = ledger.signIn(as: name) }
        var deletion = CloudDeletion.notAsked
        if ledger.pause == .accountChanged {
            deletion = .inAnotherAccount
        } else if inCloud {
            do {
                deletion = try await deleteZones(of: user)
            } catch {
                isDeleting = false
                await start()
                throw error
            }
        }
        if deletion == .deleted {
            // Until the local data is gone too, it must not go back up.
            ledger.pause(.zoneDeleted)
            try? await store.saveCloudLedger(ledger)
        }
        try await deleteLocalData()
        ledger = ledger.afterDeletingLocalData()
        cloudNeedsUpdate = false
        isDeleting = false
        if ledger.pause == nil { await start() } else { try? await store.saveCloudLedger(ledger) }
        return deletion
    }

    private func deleteZones(of user: Result<String, any Error>) async throws -> CloudDeletion {
        let status = try await container.accountStatus()
        guard status != .noAccount && status != .restricted else { return .notSignedIn }
        // Without its name, this could be another account.
        _ = try user.get()
        let zoneIDs = [Self.vaultZoneID, Self.appsZoneID] + Self.legacyZoneIDs
        let (_, results) = try await container.privateCloudDatabase.modifyRecordZones(saving: [], deleting: zoneIDs)
        for zoneID in zoneIDs {
            guard let result = results[zoneID] else { throw CKError(.partialFailure) }
            if case .failure(let error) = result, (error as? CKError)?.code != .zoneNotFound {
                throw error
            }
        }
        return .deleted
    }

    // MARK: Names

    private var container: CKContainer { CKContainer(identifier: Self.containerID) }

    private func isCurrent(_ syncEngine: CKSyncEngine) -> Bool { syncEngine === engine && ledger.pause == nil }

    private func isReplaced(_ record: CKRecord) -> Bool {
        record.recordID == Self.vaultRecordID && ledger.isReplaced(vaultCreatedAt: record.creationDate)
    }

    private func setZone(_ id: CKRecordZone.ID, exists: Bool) {
        if let zone = Self.zone(id) { ledger.setZone(zone, exists: exists) }
    }

    private func lostKeys(to zone: CloudSyncLedger.Zone) {
        ledger.lostKeys(to: zone)
        serverRecords = serverRecords.filter { Self.zone($0.key.zoneID) != zone }
    }

    private static let vaultRecordID = recordID(CloudSyncLedger.vaultName)
    private static func zoneID(_ zone: CloudSyncLedger.Zone) -> CKRecordZone.ID { CKRecordZone.ID(zoneName: zone.rawValue) }
    private static func zone(_ id: CKRecordZone.ID) -> CloudSyncLedger.Zone? { CloudSyncLedger.Zone(rawValue: id.zoneName) }

    private static func recordID(_ name: String) -> CKRecord.ID {
        CKRecord.ID(recordName: name, zoneID: zoneID(CloudSyncLedger.zone(of: name)))
    }

    private static func resumeHash(_ id: CKRecord.ID) -> String? {
        let prefix = CloudSyncLedger.resumeName("")
        guard id.zoneID == vaultZoneID, id.recordName.hasPrefix(prefix) else { return nil }
        return String(id.recordName.dropFirst(prefix.count))
    }
}
