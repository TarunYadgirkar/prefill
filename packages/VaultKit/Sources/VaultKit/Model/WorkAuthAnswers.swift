import Foundation

// What the person has picked so far. A saved entry holds all three, and a form would get a missing one as a no,
// so there is an entry only once each is picked.
public struct WorkAuthAnswers: Sendable, Equatable {
    public var authorized: Bool?
    public var requiresSponsorshipNow: Bool?
    public var requiresSponsorshipFuture: Bool?

    public init(_ saved: WorkAuthEntry? = nil) {
        authorized = saved?.authorized
        requiresSponsorshipNow = saved?.requiresSponsorshipNow
        requiresSponsorshipFuture = saved?.requiresSponsorshipFuture
    }

    public func entry(replacing saved: WorkAuthEntry?) -> WorkAuthEntry? {
        guard let authorized, let requiresSponsorshipNow, let requiresSponsorshipFuture else { return nil }
        var entry = saved ?? WorkAuthEntry()
        entry.authorized = authorized
        entry.requiresSponsorshipNow = requiresSponsorshipNow
        entry.requiresSponsorshipFuture = requiresSponsorshipFuture
        return entry
    }
}

extension VaultDocument {
    public var usWorkAuthStatus: String {
        guard let answers = workAuth["US"] else { return "Not answered" }
        if !answers.authorized { return "Not authorized" }
        return answers.requiresSponsorshipNow ? "Needs Visa" : "Authorized"
    }
}
