// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable cyclomatic_complexity function_body_length
import Foundation

public enum BridgeChange: Sendable {
    case vaultUpdated
    case applicationRecorded(String)
    case resumeAdded(sha256: String)
}

public actor BridgeDispatcher {
    // Base64 of this still fits the relay's 8 MB frame.
    static let maxResumeBytes = 5 * 1024 * 1024
    private let store: VaultStore
    private let intelligence: VaultIntelligence
    private let onChange: (@Sendable (BridgeChange) async -> Void)?

    public init(
        store: VaultStore,
        intelligence: VaultIntelligence = VaultIntelligence(),
        onChange: (@Sendable (BridgeChange) async -> Void)? = nil
    ) {
        self.store = store
        self.intelligence = intelligence
        self.onChange = onChange
    }

    public func handle(_ request: BridgeRequest) async -> BridgeResponse {
        switch request.type {
        case "getSnapshot":
            let vault = await store.loadVault()
            let apps = await store.loadApplications()
            return .snapshot(vault, intelligenceAvailable: VaultIntelligence.isAvailable, applicationCount: apps.count)

        case "getResumeData":
            guard let id = request.resumeId, let found = await store.loadResumeData(resumeId: id) else {
                return .error(code: "not_found", message: "Resume not found")
            }
            // Chrome drops a native reply over 1 MB, so the extension asks for large resumes in parts.
            if let offset = request.offset, let length = request.length, offset >= 0, length > 0 {
                return .resumeData(
                    id: found.meta.id,
                    fileName: found.meta.fileName,
                    mimeType: found.meta.mimeType,
                    base64: Data(found.data.dropFirst(offset).prefix(length)).base64EncodedString(),
                    total: found.data.count
                )
            }
            return .resumeData(
                id: found.meta.id,
                fileName: found.meta.fileName,
                mimeType: found.meta.mimeType,
                base64: found.data.base64EncodedString()
            )

        case "resolveQuestions":
            guard let questions = request.questions, !questions.isEmpty else {
                return .resolved([:])
            }
            let vault = await store.loadVault()
            let slotNames = vault.facts.map(\.label) + ["School", "Degree", "Major", "Graduation date", "Work authorization", "Sponsorship"]
            let bindings = await intelligence.bindQuestions(questions, slotNames: slotNames)
            if !bindings.isEmpty, !vault.policies.mutedHosts.contains(request.host?.lowercased() ?? "") {
                _ = try? await store.updateVault { vault in
                    for (k, v) in bindings { vault.memory.modelBindings[k] = v }
                }
            }
            return .resolved(bindings)

        case "recordMutation":
            guard let mutation = request.mutation else {
                return .error(code: "bad_request", message: "Missing mutation")
            }
            // Applications live in their own file, so an unreadable vault must not lose one.
            if mutation.kind == "recordSubmission" { return await recordSubmission(mutation) }
            return await applyMutation(mutation)

        default:
            return .error(code: "unknown_type", message: "Unsupported RPC type: \(request.type)")
        }
    }

    private func recordSubmission(_ mutation: VaultMutation) async -> BridgeResponse {
        guard let app = mutation.application else {
            return .error(code: "bad_request", message: "Missing application payload")
        }
        do {
            _ = try await store.appendApplication(app)
        } catch {
            return .error(code: "io_error", message: error.localizedDescription)
        }
        await onChange?(.applicationRecorded(app.id))
        return .mutationOk(await store.loadVault())
    }

    private func applyMutation(_ mutation: VaultMutation) async -> BridgeResponse {
        let previous: VaultDocument
        do {
            previous = try await store.loadStoredVault() ?? .empty()
        } catch {
            return .error(code: "io_error", message: error.localizedDescription)
        }
        var vault = previous
        let now = ISO8601DateFormatter().string(from: Date())

        switch mutation.kind {
        case "pinSiteItem":
            guard let host = mutation.host, let cat = mutation.slotCategory, let itemId = mutation.itemId else {
                return .error(code: "bad_request", message: "Incomplete pin mutation")
            }
            let old = vault.memory.sitePins.first { $0.host == host && $0.slotCategory == cat }
            let pinnedAt = VaultDocument.clock(after: old?.updatedAt, wholeSeconds: true)
            vault.memory.sitePins.removeAll { $0.host == host && $0.slotCategory == cat }
            vault.memory.sitePins.insert(SitePin(host: host, slotCategory: cat, itemId: itemId, updatedAt: pinnedAt), at: 0)

        case "upsertFact":
            guard let label = mutation.label, let value = mutation.value,
                  !SecretGuard.isSensitiveLabel(label), !SecretGuard.isSensitiveValue(value) else {
                return .error(code: "rejected", message: "Invalid or sensitive fact")
            }
            if let idx = vault.facts.firstIndex(where: { $0.label.caseInsensitiveCompare(label) == .orderedSame }) {
                vault.facts[idx].value = value
                // What the user saved is theirs, even over a draft, which is never filled.
                vault.facts[idx].source = mutation.source ?? "application"
                vault.facts[idx].updatedAt = VaultDocument.clock(after: vault.facts[idx].updatedAt, wholeSeconds: true)
            } else {
                vault.facts.append(FactEntry(
                    label: label,
                    value: value,
                    matchWords: mutation.matchWords ?? [],
                    scope: mutation.scope,
                    source: mutation.source ?? "application",
                    updatedAt: now
                ))
            }

        case "queueInboxItem":
            guard let itemKind = mutation.itemKind, let label = mutation.label, let value = mutation.value,
                  let sourceHost = mutation.sourceHost,
                  !SecretGuard.isSensitiveLabel(label), !SecretGuard.isSensitiveValue(value) else {
                return .error(code: "rejected", message: "Invalid or sensitive inbox item")
            }
            let item = InboxEntry(
                kind: itemKind,
                label: label,
                value: value,
                question: mutation.question,
                sourceHost: sourceHost,
                createdAt: now
            )
            do {
                // In one step, because several tabs can send the same email at once.
                let saved = try await store.updateVault(recordingEdits: true) { vault in
                    if !vault.inbox.contains(where: { $0.isSame(as: item) }) { vault.inbox.insert(item, at: 0) }
                }
                await onChange?(.vaultUpdated)
                return .mutationOk(saved)
            } catch {
                return .error(code: "io_error", message: error.localizedDescription)
            }

        case "setHostMuted":
            guard let host = mutation.host?.lowercased(), let muted = mutation.muted else {
                return .error(code: "bad_request", message: "Missing host or muted flag")
            }
            vault.policies.mutedHosts.removeAll { $0 == host }
            if muted { vault.policies.mutedHosts.append(host) }

        case "addResume":
            guard let fileName = mutation.fileName, let b64 = mutation.base64,
                  let data = Data(base64Encoded: b64), data.count <= Self.maxResumeBytes,
                  data.starts(with: Data("%PDF".utf8)) else {
                return .error(code: "rejected", message: "Resume must be a PDF under 5 MB")
            }
            do {
                let label = (fileName as NSString).deletingPathExtension
                let meta = try await store.addResume(fileName: fileName, label: label, data: data)
                await onChange?(.resumeAdded(sha256: meta.sha256))
                return .mutationOk(await store.loadVault())
            } catch {
                return .error(code: "io_error", message: error.localizedDescription)
            }

        default:
            return .error(code: "unknown_mutation", message: "Unsupported mutation kind")
        }

        do {
            let saved = try await store.saveUserEdit(vault, previous: previous)
            await onChange?(.vaultUpdated)
            return .mutationOk(saved)
        } catch {
            return .error(code: "io_error", message: error.localizedDescription)
        }
    }
}
