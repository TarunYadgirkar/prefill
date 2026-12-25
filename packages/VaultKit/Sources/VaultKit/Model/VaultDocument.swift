// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable cyclomatic_complexity file_length function_body_length inclusive_language
import Foundation

public struct YearMonth: Codable, Sendable, Equatable, Hashable {
    public var year: Int
    public var month: Int?

    public init(year: Int, month: Int? = nil) {
        self.year = year
        self.month = month
    }
}

public enum EmailRole: String, Codable, Sendable, CaseIterable {
    case personal, work, school, other
}

public enum PhoneRole: String, Codable, Sendable, CaseIterable {
    case mobile, work, home, other
}

public enum AddressRole: String, Codable, Sendable, CaseIterable {
    case current, permanent, work, other
}

public enum DegreeLevel: String, Codable, Sendable, CaseIterable {
    case high_school, associate, bachelors, masters, mba, phd, other
}

public enum LinkKind: String, Codable, Sendable, CaseIterable {
    case linkedin, github, portfolio, x, scholar, other
}

public struct EmailEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var value: String
    public var role: EmailRole
    public var label: String?

    public init(id: String = UUID().uuidString, value: String, role: EmailRole = .personal, label: String? = nil) {
        self.id = id
        self.value = value
        self.role = role
        self.label = label
    }
}

public struct PhoneEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var value: String
    public var role: PhoneRole
    public var countryDialCode: String?

    public init(id: String = UUID().uuidString, value: String, role: PhoneRole = .mobile, countryDialCode: String? = nil) {
        self.id = id
        self.value = value
        self.role = role
        self.countryDialCode = countryDialCode
    }
}

extension PhoneEntry {
    // US numbers are kept as 10 bare digits ("+1 (510) 555-0134" -> "5105550134"); others stay as typed.
    public static func normalizedValue(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let digits = trimmed.filter(\.isNumber)
        let international = trimmed.hasPrefix("+") || trimmed.hasPrefix("00")
        // Without a "+" or a break after the 1, 11 digits may be a foreign number, such as a Chinese mobile.
        let isUS = trimmed.hasPrefix("+") || trimmed.dropFirst().first?.isNumber == false
        if digits.count == 11, digits.hasPrefix("1"), isUS { return String(digits.dropFirst()) }
        if digits.count == 10, !international { return digits }
        return trimmed
    }

    // Looser than what is stored: Contacts import compares bare digits, where "+1" can no longer be told apart.
    static func comparableDigits(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let digits = trimmed.filter(\.isNumber)
        let hasCountryCode = digits.count == 11 && digits.hasPrefix("1") && !trimmed.hasPrefix("00")
        return hasCountryCode ? String(digits.dropFirst()) : digits
    }

    public static func sameNumber(_ lhs: String, _ rhs: String) -> Bool {
        comparableDigits(lhs) == comparableDigits(rhs)
    }
}

extension VaultDocument {
    public func normalizingPhones() -> VaultDocument {
        var out = self
        var phones: [PhoneEntry] = []
        for var phone in identity.phones {
            phone.value = PhoneEntry.normalizedValue(phone.value)
            guard !phones.contains(where: { PhoneEntry.sameNumber($0.value, phone.value) }) else { continue }
            phones.append(phone)
        }
        out.identity.phones = phones
        return out
    }
}

public struct AddressEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var role: AddressRole
    public var street: String
    public var street2: String?
    public var city: String
    public var state: String
    public var postalCode: String
    public var country: String

    public init(
        id: String = UUID().uuidString,
        role: AddressRole = .current,
        street: String = "",
        street2: String? = nil,
        city: String = "",
        state: String = "",
        postalCode: String = "",
        country: String = "United States"
    ) {
        self.id = id
        self.role = role
        self.street = street
        self.street2 = street2
        self.city = city
        self.state = state
        self.postalCode = postalCode
        self.country = country
    }
}

public struct LinkEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var kind: LinkKind
    public var url: String
    public var label: String?

    public init(id: String = UUID().uuidString, kind: LinkKind, url: String, label: String? = nil) {
        self.id = id
        self.kind = kind
        self.url = url
        self.label = label
    }
}

public struct EducationEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var school: String
    public var degreeLevel: DegreeLevel
    public var degreeName: String
    public var major: String
    public var minor: String?
    public var gpa: String?
    public var startDate: YearMonth?
    public var endDate: YearMonth?
    public var isCurrent: Bool?
    // When the user last changed this entry; missing on entries from before it was recorded, which count as oldest.
    public var updatedAt: String?

    public init(
        id: String = UUID().uuidString,
        school: String,
        degreeLevel: DegreeLevel = .bachelors,
        degreeName: String = "",
        major: String = "",
        minor: String? = nil,
        gpa: String? = nil,
        startDate: YearMonth? = nil,
        endDate: YearMonth? = nil,
        isCurrent: Bool? = nil
    ) {
        self.id = id
        self.school = school
        self.degreeLevel = degreeLevel
        self.degreeName = degreeName
        self.major = major
        self.minor = minor
        self.gpa = gpa
        self.startDate = startDate
        self.endDate = endDate
        self.isCurrent = isCurrent
    }
}

public struct ExperienceEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var company: String
    public var title: String
    public var location: String?
    public var startDate: YearMonth?
    public var endDate: YearMonth?
    public var isCurrent: Bool

    public init(
        id: String = UUID().uuidString,
        company: String,
        title: String = "",
        location: String? = nil,
        startDate: YearMonth? = nil,
        endDate: YearMonth? = nil,
        isCurrent: Bool = true
    ) {
        self.id = id
        self.company = company
        self.title = title
        self.location = location
        self.startDate = startDate
        self.endDate = endDate
        self.isCurrent = isCurrent
    }
}

public struct WorkAuthEntry: Codable, Sendable, Equatable {
    public var authorized: Bool
    public var requiresSponsorshipNow: Bool
    public var requiresSponsorshipFuture: Bool
    public var visaStatus: String?

    public init(
        authorized: Bool = true,
        requiresSponsorshipNow: Bool = false,
        requiresSponsorshipFuture: Bool = false,
        visaStatus: String? = "None"
    ) {
        self.authorized = authorized
        self.requiresSponsorshipNow = requiresSponsorshipNow
        self.requiresSponsorshipFuture = requiresSponsorshipFuture
        self.visaStatus = visaStatus
    }
}

public struct ResumeMeta: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var label: String
    public var fileName: String
    public var mimeType: String
    public var sizeBytes: Int
    public var sha256: String
    public var isDefault: Bool
    /// Graduation date this resume states; resumes may differ on purpose.
    public var graduation: YearMonth?
    // As on EducationEntry, except for being the default, which has its own time.
    public var updatedAt: String?
    public var defaultAt: String?

    public init(
        id: String = UUID().uuidString,
        label: String,
        fileName: String,
        mimeType: String = "application/pdf",
        sizeBytes: Int,
        sha256: String,
        isDefault: Bool = false,
        graduation: YearMonth? = nil
    ) {
        self.id = id
        self.label = label
        self.fileName = fileName
        self.mimeType = mimeType
        self.sizeBytes = sizeBytes
        self.sha256 = sha256
        self.isDefault = isDefault
        self.graduation = graduation
    }
}

public struct FactEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var label: String
    public var value: String
    public var matchWords: [String]
    public var scope: String?
    public var source: String
    public var updatedAt: String

    public init(
        id: String = UUID().uuidString,
        label: String,
        value: String,
        matchWords: [String] = [],
        scope: String? = nil,
        source: String = "manual",
        updatedAt: String = ISO8601DateFormatter().string(from: Date())
    ) {
        self.id = id
        self.label = label
        self.value = value
        self.matchWords = matchWords
        self.scope = scope
        self.source = source
        self.updatedAt = updatedAt
    }
}

public struct SavedDemographics: Codable, Sendable, Equatable {
    public var gender: String?
    public var raceEthnicity: String?
    public var veteranStatus: String?
    public var disabilityStatus: String?

    public init(gender: String? = nil, raceEthnicity: String? = nil, veteranStatus: String? = nil, disabilityStatus: String? = nil) {
        self.gender = gender
        self.raceEthnicity = raceEthnicity
        self.veteranStatus = veteranStatus
        self.disabilityStatus = disabilityStatus
    }
}

public struct SitePin: Codable, Sendable, Equatable {
    public var host: String
    public var slotCategory: String
    public var itemId: String
    public var updatedAt: String

    public init(host: String, slotCategory: String, itemId: String, updatedAt: String = ISO8601DateFormatter().string(from: Date())) {
        self.host = host
        self.slotCategory = slotCategory
        self.itemId = itemId
        self.updatedAt = updatedAt
    }
}

public struct QuestionPick: Codable, Sendable, Equatable {
    public var questionKey: String
    public var value: String
    public var slotKey: String?
    public var count: Int
    public var lastUsedAt: String
}

public struct ModelBinding: Codable, Sendable, Equatable {
    public var verdict: String
    public var slotKey: String?
    public var modelVariant: String

    public init(verdict: String, slotKey: String? = nil, modelVariant: String = "system") {
        self.verdict = verdict
        self.slotKey = slotKey
        self.modelVariant = modelVariant
    }
}

public struct UsageLogEntry: Codable, Sendable, Equatable {
    public var itemId: String
    public var host: String
    public var usedAt: String
}

public struct InboxEntry: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var kind: String
    public var label: String
    public var value: String
    public var question: String?
    public var sourceHost: String
    public var createdAt: String

    public init(
        id: String = UUID().uuidString,
        kind: String,
        label: String,
        value: String,
        question: String? = nil,
        sourceHost: String,
        createdAt: String = ISO8601DateFormatter().string(from: Date())
    ) {
        self.id = id
        self.kind = kind
        self.label = label
        self.value = value
        self.question = question
        self.sourceHost = sourceHost
        self.createdAt = createdAt
    }
}

public struct IdentitySection: Codable, Sendable, Equatable {
    public var givenName: String
    public var middleName: String?
    public var familyName: String
    public var suffix: String?
    public var preferredName: String?
    public var pronouns: String?
    public var dateOfBirth: String?
    public var emails: [EmailEntry]
    public var phones: [PhoneEntry]
    public var addresses: [AddressEntry]

    public var fullName: String {
        [givenName, familyName].filter { !$0.isEmpty }.joined(separator: " ")
    }

    public init(
        givenName: String = "",
        middleName: String? = nil,
        familyName: String = "",
        suffix: String? = nil,
        preferredName: String? = nil,
        pronouns: String? = nil,
        dateOfBirth: String? = nil,
        emails: [EmailEntry] = [],
        phones: [PhoneEntry] = [],
        addresses: [AddressEntry] = []
    ) {
        self.givenName = givenName
        self.middleName = middleName
        self.familyName = familyName
        self.suffix = suffix
        self.preferredName = preferredName
        self.pronouns = pronouns
        self.dateOfBirth = dateOfBirth
        self.emails = emails
        self.phones = phones
        self.addresses = addresses
    }
}

public struct PoliciesSection: Codable, Sendable, Equatable {
    public var demographics: String
    public var savedDemographics: SavedDemographics?
    public var demographicsEditedAt: String?
    public var mutedHosts: [String]

    public init(demographics: String = "decline", savedDemographics: SavedDemographics? = nil, mutedHosts: [String] = []) {
        self.demographics = demographics
        self.savedDemographics = savedDemographics
        self.mutedHosts = mutedHosts
    }
}

public struct MemorySection: Codable, Sendable, Equatable {
    public var sitePins: [SitePin]
    public var questionPicks: [QuestionPick]
    public var modelBindings: [String: ModelBinding]
    public var usageLog: [UsageLogEntry]

    public init(
        sitePins: [SitePin] = [],
        questionPicks: [QuestionPick] = [],
        modelBindings: [String: ModelBinding] = [:],
        usageLog: [UsageLogEntry] = []
    ) {
        self.sitePins = sitePins
        self.questionPicks = questionPicks
        self.modelBindings = modelBindings
        self.usageLog = usageLog
    }
}

public struct VaultDocument: Codable, Sendable, Equatable {
    public var version: Int
    public var updatedAt: String
    public var identity: IdentitySection
    public var links: [LinkEntry]
    public var education: [EducationEntry]
    public var experience: [ExperienceEntry]
    public var workAuth: [String: WorkAuthEntry]
    public var resumes: [ResumeMeta]
    public var facts: [FactEntry]
    public var policies: PoliciesSection
    public var memory: MemorySection
    public var inbox: [InboxEntry]
    // Item key -> "d:<time>" when the user deleted it, "a:<time>" when they added it back. See VaultTombstones.swift.
    public var tombstones: [String: String]?
    // When the user last changed a name or work authorization. Every save bumps updatedAt, so it can't order these.
    public var profileEditedAt: String?

    public init(
        version: Int = 1,
        updatedAt: String = ISO8601DateFormatter().string(from: Date()),
        identity: IdentitySection = IdentitySection(),
        links: [LinkEntry] = [],
        education: [EducationEntry] = [],
        experience: [ExperienceEntry] = [],
        workAuth: [String: WorkAuthEntry] = [:],
        resumes: [ResumeMeta] = [],
        facts: [FactEntry] = [],
        policies: PoliciesSection = PoliciesSection(),
        memory: MemorySection = MemorySection(),
        inbox: [InboxEntry] = []
    ) {
        self.version = version
        self.updatedAt = updatedAt
        self.identity = identity
        self.links = links
        self.education = education
        self.experience = experience
        self.workAuth = workAuth
        self.resumes = resumes
        self.facts = facts
        self.policies = policies
        self.memory = memory
        self.inbox = inbox
    }

    public static func empty() -> VaultDocument { VaultDocument() }

    public var totalItemCount: Int {
        identity.emails.count + identity.phones.count + identity.addresses.count +
            links.count + education.count + experience.count + resumes.count + facts.count
    }

    public func merged(with incoming: VaultDocument) -> VaultDocument {
        // Deletes go first: a renamed entry keeps its id, so the old name here would block the new one.
        let events = Self.latestEvents(tombstones, incoming.tombstones)
        let other = incoming.applyingTombstones(events)
        let mine = applyingTombstones(events)
        var out = mine
        out.updatedAt = max(self.updatedAt, other.updatedAt)
        // The copy in which the user changed a single value last wins it, if it has one; lists below only ever gain entries.
        // Builds that didn't record a time for each value recorded one for all of them.
        func isNewer(_ key: String) -> Bool {
            let (mine, theirs) = (tombstones?[key]?.dropFirst(2) ?? "", incoming.tombstones?[key]?.dropFirst(2) ?? "")
            return mine == theirs ? (other.profileEditedAt ?? "") > (profileEditedAt ?? "") : theirs > mine
        }
        out.profileEditedAt = max(profileEditedAt ?? "", other.profileEditedAt ?? "").nilIfEmpty
        out.identity.takeNonEmptyNames(from: other.identity, where: isNewer)
        out.workAuth.merge(other.workAuth.filter { isNewer("work:" + $0.key) }) { _, newer in newer }

        if out.identity.givenName.isEmpty { out.identity.givenName = other.identity.givenName }
        if out.identity.familyName.isEmpty { out.identity.familyName = other.identity.familyName }
        if (out.identity.middleName ?? "").isEmpty { out.identity.middleName = other.identity.middleName }
        if (out.identity.preferredName ?? "").isEmpty { out.identity.preferredName = other.identity.preferredName }
        if (out.identity.pronouns ?? "").isEmpty { out.identity.pronouns = other.identity.pronouns }
        if (out.identity.dateOfBirth ?? "").isEmpty { out.identity.dateOfBirth = other.identity.dateOfBirth }

        for e in other.identity.emails where !out.identity.emails.contains(where: { $0.value.caseInsensitiveCompare(e.value) == .orderedSame }) {
            out.identity.emails.append(e)
        }
        for p in other.identity.phones {
            let digits = p.value.filter(\.isNumber)
            if !digits.isEmpty && !out.identity.phones.contains(where: { PhoneEntry.sameNumber($0.value, p.value) }) {
                out.identity.phones.append(p)
            }
        }
        for a in other.identity.addresses where !out.identity.addresses.contains(where: { $0.street == a.street && $0.city == a.city }) {
            out.identity.addresses.append(a)
        }
        for l in other.links where !out.links.contains(where: { $0.url.caseInsensitiveCompare(l.url) == .orderedSame }) {
            out.links.append(l)
        }
        for edu in other.education {
            // A school added on both devices has two ids. Two degrees at one school are both in `other`, so they stay two.
            let known = out.education.firstIndex { $0.id == edu.id } ?? out.education.firstIndex { mine in
                mine.school == edu.school && !edu.school.isEmpty && !other.education.contains { $0.id == mine.id }
            }
            if let known {
                if (edu.updatedAt ?? "") > (out.education[known].updatedAt ?? "") { out.education[known] = edu }
            } else {
                out.education.append(edu)
            }
        }
        for exp in other.experience where !out.experience.contains(where: { $0.id == exp.id || ($0.company == exp.company && !$0.company.isEmpty) }) {
            out.experience.append(exp)
        }
        for (jur, wa) in other.workAuth where out.workAuth[jur] == nil {
            out.workAuth[jur] = wa
        }
        // Builds without a time for each value take them over only along with a later time for all of them.
        let latest = (other.profileEditedAt ?? "") > (profileEditedAt ?? "") ? other : mine
        if out.identity.profileFields != latest.identity.profileFields || out.workAuth != latest.workAuth {
            out.profileEditedAt = out.profileEditedAt.map { Self.clock(after: $0, now: .distantPast) }
        }
        // Each device may have picked its own default, or deleted the other's. The latest pick stays, and with no times
        // that is this device's, whose resumes come first.
        let picked = (out.resumes + other.resumes).filter(\.isDefault).max { ($0.defaultAt ?? "") < ($1.defaultAt ?? "") }
        for var res in other.resumes {
            if let known = out.resumes.firstIndex(where: { $0.sha256 == res.sha256 }) {
                // Site pins point at this device's id.
                res.id = out.resumes[known].id
                if (res.updatedAt ?? "") > (out.resumes[known].updatedAt ?? "") { out.resumes[known] = res }
            } else {
                out.resumes.append(res)
            }
        }
        for index in out.resumes.indices {
            out.resumes[index].isDefault = out.resumes[index].sha256 == (picked ?? out.resumes[0]).sha256
            out.resumes[index].defaultAt = out.resumes[index].isDefault ? picked?.defaultAt : nil
        }
        for fact in other.facts {
            let sharing = out.facts.indices.filter { Self.key(out.facts[$0]) == Self.key(fact) }
            // Two entries with one label are separate answers, so only a lone one stands for its label.
            let isLone = sharing.count == 1 && other.facts.filter { Self.key($0) == Self.key(fact) }.count == 1
            if let idx = out.facts.firstIndex(where: { $0.id == fact.id }) ?? (isLone ? sharing[0] : nil) {
                if fact.updatedAt > out.facts[idx].updatedAt { out.facts[idx] = fact }
            } else if !sharing.contains(where: { out.facts[$0].value == fact.value }) {
                out.facts.append(fact)
            }
        }
        for pin in other.memory.sitePins {
            if let idx = out.memory.sitePins.firstIndex(where: { $0.host == pin.host && $0.slotCategory == pin.slotCategory }) {
                if pin.updatedAt > out.memory.sitePins[idx].updatedAt { out.memory.sitePins[idx] = pin }
            } else {
                out.memory.sitePins.append(pin)
            }
        }
        for (k, v) in other.memory.modelBindings where out.memory.modelBindings[k] == nil {
            out.memory.modelBindings[k] = v
        }
        if (other.policies.demographicsEditedAt ?? "") > (policies.demographicsEditedAt ?? "") {
            out.policies.demographics = other.policies.demographics
            out.policies.savedDemographics = other.policies.savedDemographics
            out.policies.demographicsEditedAt = other.policies.demographicsEditedAt
        }
        for host in other.policies.mutedHosts where !out.policies.mutedHosts.contains(host) {
            out.policies.mutedHosts.append(host)
        }
        for item in other.inbox {
            if let known = out.inbox.firstIndex(where: { $0.id == item.id }) ?? out.inbox.firstIndex(where: { $0.isSame(as: item) }) {
                // One id on both devices, so that approving it on one removes it from the other.
                out.inbox[known].id = min(out.inbox[known].id, item.id)
            } else {
                out.inbox.append(item)
            }
        }
        return out
    }
}
