import Foundation

// An entry that two devices can each have entered by hand, told apart only by its name.
protocol NamedEntry: Codable, Equatable, Identifiable, Sendable, SendableMetatype {
    var id: String { get set }
    // nil when blank, which says nothing about which entry it is.
    var name: String? { get }
    // Keeps what is set here. A value every new entry starts with counts as blank.
    func filled(from other: Self) -> Self
}

extension EducationEntry: NamedEntry {
    var name: String? { school.nilIfEmpty }

    func filled(from other: EducationEntry) -> EducationEntry {
        var out = self
        if degreeLevel == EducationEntry(school: "").degreeLevel { out.degreeLevel = other.degreeLevel }
        out.degreeName = degreeName.nilIfEmpty ?? other.degreeName
        out.major = major.nilIfEmpty ?? other.major
        out.minor = minor?.nilIfEmpty ?? other.minor
        out.gpa = gpa?.nilIfEmpty ?? other.gpa
        out.startDate = startDate ?? other.startDate
        out.endDate = endDate ?? other.endDate
        out.isCurrent = isCurrent ?? other.isCurrent
        return out
    }
}

extension ExperienceEntry: NamedEntry {
    var name: String? { company.nilIfEmpty }

    func filled(from other: ExperienceEntry) -> ExperienceEntry {
        var out = self
        out.title = title.nilIfEmpty ?? other.title
        out.location = location?.nilIfEmpty ?? other.location
        out.startDate = startDate ?? other.startDate
        if endDate == nil, isCurrent { (out.endDate, out.isCurrent) = (other.endDate, other.isCurrent) }
        return out
    }
}

extension AddressEntry: NamedEntry {
    var name: String? { (street + city).isEmpty ? nil : street + "\n" + city }

    func filled(from other: AddressEntry) -> AddressEntry {
        var out = self
        out.street2 = street2?.nilIfEmpty ?? other.street2
        out.state = state.nilIfEmpty ?? other.state
        out.postalCode = postalCode.nilIfEmpty ?? other.postalCode
        return out
    }
}
