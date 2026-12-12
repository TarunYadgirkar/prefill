// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable cyclomatic_complexity
import CloudKit
import Foundation
import VaultKit

// Syncs VaultV2 (vault JSON + Resume PDF CKAssets) and ApplicationsV2 zones in private iCloud
// (iCloud.com.tarunyadgirkar.prefill) using CKSyncEngine. Uses field-level merge so concurrent
// Mac and iPhone edits never clobber each other.
public actor VaultCloudSync: CKSyncEngineDelegate {
    public static let containerID = "iCloud.com.tarunyadgirkar.prefill"
    public static let vaultZoneID = CKRecordZone.ID(zoneName: "VaultV2")
    public static let appsZoneID = CKRecordZone.ID(zoneName: "ApplicationsV2")
    private static let vaultRecordID = CKRecord.ID(recordName: "vault-v1", zoneID: vaultZoneID)

    private let store: VaultStore
    private let stateURL: URL
    private var engine: CKSyncEngine?
    // Last record iCloud returned per ID; saving a fresh CKRecord over one that exists fails with serverRecordChanged.
    private var serverRecords: [CKRecord.ID: CKRecord] = [:]
    private var onRemoteUpdate: (@Sendable () async -> Void)?

    public init(store: VaultStore, onRemoteUpdate: (@Sendable () async -> Void)? = nil) {
        self.store = store
        self.stateURL = store.directory.appending(path: "cloud-sync-v2.bin")
        self.onRemoteUpdate = onRemoteUpdate
    }

    public func start() async {
        guard engine == nil else { return }
        let savedState = (try? Data(contentsOf: stateURL)).flatMap {
            try? JSONDecoder().decode(CKSyncEngine.State.Serialization.self, from: $0)
        }
        let db = CKContainer(identifier: Self.containerID).privateCloudDatabase
        let config = CKSyncEngine.Configuration(database: db, stateSerialization: savedState, delegate: self)
        let syncEngine = CKSyncEngine(config)
        self.engine = syncEngine
        if savedState == nil {
            syncEngine.state.add(pendingDatabaseChanges: [
                .saveZone(CKRecordZone(zoneID: Self.vaultZoneID)),
                .saveZone(CKRecordZone(zoneID: Self.appsZoneID))
            ])
        }
        try? await syncEngine.fetchChanges()
    }

    public func pushVault() {
        engine?.state.add(pendingRecordZoneChanges: [.saveRecord(Self.vaultRecordID)])
    }

    public func pushResume(sha256: String) {
        let recordID = CKRecord.ID(recordName: "resume-\(sha256)", zoneID: Self.vaultZoneID)
        engine?.state.add(pendingRecordZoneChanges: [.saveRecord(recordID)])
    }

    public func pushApplication(id: String) {
        let recordID = CKRecord.ID(recordName: "app-\(id)", zoneID: Self.appsZoneID)
        engine?.state.add(pendingRecordZoneChanges: [.saveRecord(recordID)])
    }

    public func pushApplications(ids: [String]) {
        guard !ids.isEmpty else { return }
        let changes = ids.map {
            CKSyncEngine.PendingRecordZoneChange.saveRecord(CKRecord.ID(recordName: "app-\($0)", zoneID: Self.appsZoneID))
        }
        engine?.state.add(pendingRecordZoneChanges: changes)
    }

    // v1 zones ("Applications", "Card") live in the same container and go too.
    private static let legacyZoneIDs = ["Applications", "Card"].map { CKRecordZone.ID(zoneName: $0) }

    // Throws unless iCloud confirms every zone is gone, so the caller keeps local data on failure.
    // A signed-in account iCloud can't answer for right now may still hold a copy, so it counts as one.
    // Returns false when no usable iCloud account was signed in, so nothing in iCloud could be deleted.
    @discardableResult
    public func deleteCloudZones() async throws -> Bool {
        let container = CKContainer(identifier: Self.containerID)
        let status = try await container.accountStatus()
        let reachable = status != .noAccount && status != .restricted
        if reachable {
            let zoneIDs = [Self.vaultZoneID, Self.appsZoneID] + Self.legacyZoneIDs
            let (_, results) = try await container.privateCloudDatabase.modifyRecordZones(saving: [], deleting: zoneIDs)
            for zoneID in zoneIDs {
                guard let result = results[zoneID] else { throw CKError(.partialFailure) }
                if case .failure(let error) = result, (error as? CKError)?.code != .zoneNotFound {
                    throw error
                }
            }
        }
        engine = nil
        serverRecords = [:]
        if FileManager.default.fileExists(atPath: stateURL.path(percentEncoded: false)) {
            try FileManager.default.removeItem(at: stateURL)
        }
        return reachable
    }

    public func handleEvent(_ event: CKSyncEngine.Event, syncEngine: CKSyncEngine) async {
        switch event {
        case .stateUpdate(let update):
            if let data = try? JSONEncoder().encode(update.stateSerialization) {
                try? FileManager.default.createDirectory(at: stateURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? data.write(to: stateURL, options: .atomic)
            }
        case .fetchedRecordZoneChanges(let changes):
            var didChange = false
            for deletion in changes.deletions { serverRecords[deletion.recordID] = nil }
            for mod in changes.modifications {
                let record = mod.record
                serverRecords[record.recordID] = record
                if record.recordID == Self.vaultRecordID {
                    if await mergeRemoteVault(record) { didChange = true }
                } else if record.recordID.zoneID == Self.vaultZoneID,
                          record.recordID.recordName.hasPrefix("resume-"),
                          let asset = record["pdf"] as? CKAsset,
                          let fileURL = asset.fileURL {
                    let sha = String(record.recordID.recordName.dropFirst("resume-".count))
                    try? await store.importResumeBlob(sha256: sha, from: fileURL)
                    didChange = true
                } else if record.recordID.zoneID == Self.appsZoneID,
                          let payload = record.encryptedValues["payload"] as? Data,
                          let app = try? JSONDecoder().decode(SubmittedApplication.self, from: payload) {
                    _ = try? await store.appendApplication(app)
                    didChange = true
                }
            }
            if didChange { await onRemoteUpdate?() }
        case .sentRecordZoneChanges(let sent):
            await handleSent(sent, syncEngine: syncEngine)
        default:
            break
        }
    }

    private func mergeRemoteVault(_ record: CKRecord) async -> Bool {
        guard let payload = record.encryptedValues["payload"] as? Data,
              let incoming = try? JSONDecoder().decode(VaultDocument.self, from: payload) else { return false }
        let current = await store.loadVault()
        let merged = current.merged(with: incoming)
        guard merged != current else { return false }
        try? await store.saveVault(merged)
        return true
    }

    private func handleSent(_ sent: CKSyncEngine.Event.SentRecordZoneChanges, syncEngine: CKSyncEngine) async {
        for record in sent.savedRecords { serverRecords[record.recordID] = record }
        var retry: [CKSyncEngine.PendingRecordZoneChange] = []
        var didChange = false
        for failure in sent.failedRecordSaves {
            let id = failure.record.recordID
            switch failure.error.code {
            case .serverRecordChanged:
                guard let server = failure.error.serverRecord else { continue }
                serverRecords[id] = server
                if id == Self.vaultRecordID, await mergeRemoteVault(server) { didChange = true }
                retry.append(.saveRecord(id))
            case .zoneNotFound:
                serverRecords[id] = nil
                syncEngine.state.add(pendingDatabaseChanges: [.saveZone(CKRecordZone(zoneID: id.zoneID))])
                retry.append(.saveRecord(id))
            case .unknownItem:
                serverRecords[id] = nil
                retry.append(.saveRecord(id))
            default:
                break
            }
        }
        if !retry.isEmpty { syncEngine.state.add(pendingRecordZoneChanges: retry) }
        if didChange { await onRemoteUpdate?() }
    }

    private func record(type: String, id: CKRecord.ID) -> CKRecord {
        serverRecords[id] ?? CKRecord(recordType: type, recordID: id)
    }

    public func nextRecordZoneChangeBatch(
        _ context: CKSyncEngine.SendChangesContext,
        syncEngine: CKSyncEngine
    ) async -> CKSyncEngine.RecordZoneChangeBatch? {
        let pending = syncEngine.state.pendingRecordZoneChanges.filter { context.options.scope.contains($0) }
        guard !pending.isEmpty else { return nil }
        let batch = Array(pending.prefix(50))
        let vault = await store.loadVault()
        let apps = await store.loadApplications()
        var records: [CKRecord.ID: CKRecord] = [:]

        for change in batch {
            guard case .saveRecord(let id) = change else { continue }
            if id == Self.vaultRecordID, let data = try? JSONEncoder().encode(vault) {
                let rec = record(type: "VaultItem", id: id)
                rec.encryptedValues["payload"] = data
                records[id] = rec
            } else if id.zoneID == Self.vaultZoneID && id.recordName.hasPrefix("resume-") {
                let sha = String(id.recordName.dropFirst("resume-".count))
                let fileURL = await store.resumeFileURL(sha256: sha)
                if FileManager.default.fileExists(atPath: fileURL.path(percentEncoded: false)) {
                    let rec = record(type: "ResumeAsset", id: id)
                    rec["pdf"] = CKAsset(fileURL: fileURL)
                    records[id] = rec
                }
            } else if id.zoneID == Self.appsZoneID {
                let appId = id.recordName.replacingOccurrences(of: "app-", with: "")
                if let app = apps.first(where: { $0.id == appId }), let data = try? JSONEncoder().encode(app) {
                    let rec = record(type: "ApplicationItem", id: id)
                    rec.encryptedValues["payload"] = data
                    records[id] = rec
                }
            }
        }
        let ready = records
        return await CKSyncEngine.RecordZoneChangeBatch(pendingChanges: batch) { ready[$0] }
    }
}
