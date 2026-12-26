import Foundation

// The records this device's data makes up: record name -> hash of its content.
public struct CloudItems: Sendable, Equatable {
    public var present: [String: String] = [:]
    // PDFs of resumes the user deleted.
    public var deleted: Set<String> = []
    // Resumes the vault lists without their PDF here.
    public var missingResumes: Set<String> = []
    // The file is missing or doesn't decode. One that can't be read right now is neither lost nor present.
    public var isVaultLost = false
    public var areApplicationsLost = false
    public var canReadApplications = true
}

// What iCloud is known to hold, so that everything else here gets uploaded, and whether syncing is paused.
// Kept on this device only.
public struct CloudSyncLedger: Codable, Sendable, Equatable {
    public enum Pause: String, Codable, Sendable {
        case zoneDeleted, accountChanged
    }

    public enum Zone: String, Codable, Sendable, CaseIterable {
        case vault = "VaultV2", applications = "ApplicationsV2"
    }

    public static let vaultName = "vault-v1"
    public static func resumeName(_ sha256: String) -> String { "resume-" + sha256 }
    public static func applicationName(_ id: String) -> String { "app-" + id }
    public static func zone(of name: String) -> Zone { name.hasPrefix("app-") ? .applications : .vault }

    // Neither can equal a content hash. `unsure`: iCloud has this record, but not surely what is here.
    private static let deleted = "deleted", unsure = "unsure"

    public private(set) var pause: Pause?
    private var account: String?
    private var zones: Set<Zone> = []
    private var confirmed: [String: String] = [:]
    // The last vault payload from iCloud that is part of the vault here, and when its record was made.
    private var vaultTakenIn: String?
    private var vaultCreatedAt: Date?
    private var lacksApplications: Bool?
    // Since when something here has been waiting for iCloud, and how many sends in a row failed with nothing saved.
    private var unsentSince: Date?
    private var failedSends: Int?

    public init() {}

    // For a device that an older version synced without a ledger. That version could replace a list of applications it
    // couldn't read with a shorter one, and nothing here tells.
    public static func afterUpdate() -> CloudSyncLedger {
        var out = CloudSyncLedger()
        out.zones = Set(Zone.allCases)
        out.lacksApplications = true
        return out
    }

    // MARK: What iCloud reported

    public mutating func confirm(_ name: String, hash: String?) {
        confirmed[name] = hash ?? Self.unsure
        zones.insert(Self.zone(of: name))
    }

    public mutating func tookInVault(_ payload: Data, createdAt: Date?) {
        vaultTakenIn = VaultStore.sha256(payload)
        vaultCreatedAt = createdAt
    }

    // Merging such a copy again would only undo what was changed here since.
    public func hasTakenIn(vault payload: Data) -> Bool { vaultTakenIn == VaultStore.sha256(payload) }

    // The vault record is never deleted on its own, so a newer one means that its zone was deleted and made again.
    public func isReplaced(vaultCreatedAt other: Date?) -> Bool {
        guard let vaultCreatedAt, let other else { return false }
        return abs(other.timeIntervalSince(vaultCreatedAt)) > 1
    }

    public var mayLackApplications: Bool { lacksApplications == true }
    public mutating func fetchedAllApplications() { lacksApplications = nil }

    public mutating func confirmDeleted(_ name: String) { confirmed[name] = Self.deleted }

    public mutating func setZone(_ zone: Zone, exists: Bool) {
        if exists { zones.insert(zone) } else { zones.remove(zone) }
    }

    // iCloud emptied the zone itself, for example after an account recovery. Nobody deleted anything, so it all goes up again.
    public mutating func lostKeys(to zone: Zone) {
        zones.remove(zone)
        confirmed = confirmed.filter { Self.zone(of: $0.key) != zone }
        if zone == .vault { (vaultTakenIn, vaultCreatedAt) = (nil, nil) }
    }

    public func holds(_ name: String, hash: String?) -> Bool { hash != nil && confirmed[name] == hash }
    public func isSure(of name: String) -> Bool { confirmed[name].map { $0 != Self.unsure } ?? false }

    // MARK: Pausing

    public mutating func pause(_ reason: Pause) { pause = reason }

    // False when the data here belongs to another account, which pauses syncing until the user decides.
    public mutating func signIn(as user: String) -> Bool {
        guard account == nil || account == user else {
            pause = .accountChanged
            return false
        }
        account = user
        // Nothing was ever confirmed, so no zone can have been deleted since.
        if confirmed.isEmpty { zones = [] }
        if pause == .accountChanged { pause = nil }
        return pause == nil
    }

    public mutating func signOut(of user: String) { account = account ?? user }

    // The user chose to sync again. False when the card they answered no longer applies, because the account changed
    // since, or when nobody can say which account this is.
    public mutating func restart(answering answered: Pause?, as user: String?) -> Bool {
        guard let user else { return false }
        if pause == .zoneDeleted { _ = signIn(as: user) }
        guard let pause, pause == answered else { return false }
        self = CloudSyncLedger()
        account = user
        return true
    }

    // In another account, syncing stays paused: starting again would download that account's data.
    public func afterDeletingLocalData() -> CloudSyncLedger {
        var out = CloudSyncLedger()
        if pause == .accountChanged { (out.pause, out.account) = (pause, account) }
        return out
    }

    // MARK: What to send

    public struct Changes: Sendable, Equatable {
        public var newZones: Set<Zone> = []
        public var saves: [String] = []
        public var deletes: [String] = []
    }

    public func changes(for items: CloudItems) -> Changes {
        guard pause == nil else { return Changes() }
        var saves = items.present.filter { confirmed[$0.key] != $0.value }.keys.sorted()
        // The vault goes first: it says which resumes exist.
        if let index = saves.firstIndex(of: Self.vaultName) { saves.insert(saves.remove(at: index), at: 0) }
        return Changes(
            newZones: Set(saves.map(Self.zone)).subtracting(zones),
            saves: saves,
            deletes: items.deleted.filter { zones.contains(Self.zone(of: $0)) && confirmed[$0] != Self.deleted }.sorted()
        )
    }

    // The order to send in: the vault, then what iCloud never reported having, which may be only on this device,
    // then copies iCloud already has an older or unsure version of.
    public func sendRank(_ name: String) -> Int {
        if name == Self.vaultName { return 0 }
        return confirmed[name] == nil ? 1 : 2
    }

    // MARK: Stuck uploads

    public mutating func noteQueue(_ changes: Changes, now: Date = .now) {
        if changes.saves.isEmpty && changes.deletes.isEmpty {
            unsentSince = nil
            failedSends = nil
        } else if unsentSince == nil {
            unsentSince = now
        }
    }

    public mutating func noteSent(saved: Bool, failed: Bool) {
        if saved {
            failedSends = nil
        } else if failed {
            failedSends = (failedSends ?? 0) + 1
        }
    }

    // How long to wait before sending saves iCloud turned down for now again: what iCloud asked for, kept between
    // half a minute and a quarter hour.
    public static func retryDelay(afterSeconds seconds: Double?) -> Duration {
        .seconds(min(max(seconds ?? 60, 30), 15 * 60))
    }

    // "iCloud on" says nothing about whether uploads go through, so this is what tells the user.
    public func areUploadsStuck(now: Date = .now) -> Bool {
        if (failedSends ?? 0) >= 3 { return true }
        return unsentSince.map { now.timeIntervalSince($0) > 24 * 60 * 60 } ?? false
    }

    // iCloud only sends what changed since last time, so what was lost here needs everything fetched again.
    public func needsFullFetch(_ items: CloudItems) -> Bool {
        if items.isVaultLost || items.areApplicationsLost { return true }
        let applications = items.present.keys.filter { $0.hasPrefix("app-") }
        // Nothing was tracked before this version, so any gap counts.
        if confirmed.isEmpty { return !items.missingResumes.isEmpty || (items.canReadApplications && applications.isEmpty) }
        let held = confirmed.filter { $0.value != Self.deleted }.keys
        return held.contains {
            items.missingResumes.contains($0)
                || (items.canReadApplications && $0.hasPrefix("app-") && items.present[$0] == nil)
        }
    }

    // PDFs that came before the vault that lists them, and weren't kept then. iCloud doesn't send them again by itself.
    public func leftOut(_ items: CloudItems) -> [String] {
        items.missingResumes.filter { isSure(of: $0) && confirmed[$0] != Self.deleted }
    }

    // MARK: Failed saves

    public enum SaveFailure: Sendable {
        case changedOnServer, recordMissing, zoneMissing, zoneDeletedByUser, other
    }

    public enum Response: Sendable {
        case merge, resend, createZone, pause, wait
    }

    public func response(to failure: SaveFailure, saving name: String) -> Response {
        switch failure {
        case .changedOnServer: .merge
        case .zoneDeletedByUser: .pause
        // A zone that was there before is gone because someone deleted it, here or on another device.
        case .zoneMissing: zones.contains(Self.zone(of: name)) ? .pause : .createZone
        // Only resumes are ever deleted one at a time, so any other missing record means its zone was replaced.
        case .recordMissing: name.hasPrefix("resume-") ? .resend : .pause
        case .other: .wait
        }
    }
}

public enum CloudNotice: Sendable, Equatable {
    case paused(CloudSyncLedger.Pause)
    // iCloud holds a vault this version can't read.
    case needsUpdate
    // Changes here keep failing to upload, or have waited more than a day.
    case uploadsStuck
}

// What Delete All did with the copy in iCloud.
public enum CloudDeletion: Sendable, Equatable {
    case deleted, notSignedIn, inAnotherAccount, notAsked

    public var message: String {
        switch self {
        case .deleted: "Deleted everything Prefill saved on this device and in iCloud."
        case .notSignedIn: "Deleted everything on this device. To delete the iCloud copy too, sign in to iCloud and delete again."
        case .inAnotherAccount:
            "Deleted Prefill's data from this device. The copy in the other Apple Account remains. "
                + "Sign in to that account and delete again to remove it."
        case .notAsked: "Deleted Prefill's data from this device."
        }
    }
}
