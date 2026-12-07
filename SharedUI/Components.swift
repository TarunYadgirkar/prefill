import SwiftUI

public struct PrefillBrandMark: View {
    public var size: CGFloat = 26

    public init(size: CGFloat = 26) {
        self.size = size
    }

    public var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [Color(red: 0.149, green: 0.404, blue: 1.0), Color(red: 0.071, green: 0.267, blue: 0.812)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
            HStack(alignment: .top, spacing: size * 0.05) {
                RoundedRectangle(cornerRadius: size * 0.08, style: .continuous)
                    .fill(Color.white)
                    .frame(width: size * 0.15, height: size * 0.56)
                ZStack {
                    RoundedRectangle(cornerRadius: size * 0.15, style: .continuous)
                        .fill(Color.white)
                        .frame(width: size * 0.34, height: size * 0.30)
                    RoundedRectangle(cornerRadius: size * 0.03, style: .continuous)
                        .fill(Color(red: 0.086, green: 0.298, blue: 0.878))
                        .frame(width: size * 0.15, height: size * 0.055)
                }
            }
        }
        .frame(width: size, height: size)
    }
}

public struct PrefillCard<Content: View>: View {
    private let padding: CGFloat
    private let content: Content

    public init(padding: CGFloat = 16, @ViewBuilder content: () -> Content) {
        self.padding = padding
        self.content = content()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(padding)
        .background(PrefillPalette.surface)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(PrefillPalette.rule, lineWidth: 1)
        )
        .shadow(color: Color.black.opacity(0.04), radius: 10, x: 0, y: 3)
    }
}

public struct PrefillSectionTitle<Trailing: View>: View {
    private let title: String
    private let trailing: Trailing

    public init(_ title: String, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(alignment: .center, spacing: 8) {
            Text(title.uppercased())
                .font(PrefillType.mono(11).weight(.medium))
                .tracking(0.6)
                .foregroundStyle(PrefillPalette.pencil)
            Spacer()
            trailing
        }
    }
}

public extension PrefillSectionTitle where Trailing == EmptyView {
    init(_ title: String) {
        self.init(title) { EmptyView() }
    }
}

public enum PrefillBadgeTone {
    case accent
    case saved
    case needsYou
    case danger
    case neutral

    var background: Color {
        switch self {
        case .accent: PrefillPalette.fillSoft
        case .saved: PrefillPalette.savedSoft
        case .needsYou: PrefillPalette.needsYouSoft
        case .danger: PrefillPalette.dangerSoft
        case .neutral: PrefillPalette.surfaceSubtle
        }
    }

    var foreground: Color {
        switch self {
        case .accent: PrefillPalette.accentText
        case .saved: PrefillPalette.saved
        case .needsYou: PrefillPalette.needsYou
        case .danger: PrefillPalette.danger
        case .neutral: PrefillPalette.pencil
        }
    }
}

public struct PrefillPillBadge: View {
    private let text: String
    private let tone: PrefillBadgeTone
    private let showDot: Bool

    public init(_ text: String, tone: PrefillBadgeTone = .neutral, showDot: Bool = false) {
        self.text = text
        self.tone = tone
        self.showDot = showDot
    }

    public var body: some View {
        HStack(spacing: 5) {
            if showDot {
                Circle()
                    .fill(tone.foreground)
                    .frame(width: 6, height: 6)
            }
            Text(text)
                .font(PrefillType.mono(10.5).weight(.medium))
                .monospacedDigit()
                .foregroundStyle(tone.foreground)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3.5)
        .background(tone.background)
        .clipShape(Capsule())
    }
}

public struct PrefillMetricTile: View {
    private let value: String
    private let label: String
    private let tone: PrefillBadgeTone

    public init(value: String, label: String, tone: PrefillBadgeTone = .neutral) {
        self.value = value
        self.label = label
        self.tone = tone
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(value)
                .font(PrefillType.display(22))
                .monospacedDigit()
                .foregroundStyle(tone == .neutral ? PrefillPalette.ink : tone.foreground)
                .lineLimit(1)
            Text(label.uppercased())
                .font(PrefillType.mono(10))
                .tracking(0.5)
                .foregroundStyle(PrefillPalette.pencil)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(PrefillPalette.surface)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(PrefillPalette.rule, lineWidth: 1)
        )
    }
}

public struct PrefillCompanyMonogram: View {
    private let company: String
    private let size: CGFloat

    public init(company: String, size: CGFloat = 34) {
        self.company = company
        self.size = size
    }

    private static let palette: [(bg: Color, fg: Color)] = [
        (PrefillPalette.dynamic(light: 0xE8F0FF, dark: 0x192948), PrefillPalette.dynamic(light: 0x164CE0, dark: 0x75A3FF)),
        (PrefillPalette.dynamic(light: 0xE6F7EF, dark: 0x112E24), PrefillPalette.dynamic(light: 0x0E8A58, dark: 0x3DD696)),
        (PrefillPalette.dynamic(light: 0xEBF0F8, dark: 0x1E2738), PrefillPalette.dynamic(light: 0x334155, dark: 0xCBD5E1)),
        (PrefillPalette.dynamic(light: 0xE6F4F7, dark: 0x122A33), PrefillPalette.dynamic(light: 0x0E7490, dark: 0x5CC8E0)),
        (PrefillPalette.dynamic(light: 0xFFF2E5, dark: 0x332211), PrefillPalette.dynamic(light: 0xB85500, dark: 0xF5A54A)),
        (PrefillPalette.dynamic(light: 0xEEF0F6, dark: 0x222638), PrefillPalette.dynamic(light: 0x3F4E78, dark: 0x9EB0E0)),
    ]

    private var initial: String {
        let trimmed = company.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let first = trimmed.first else { return "?" }
        return String(first).uppercased()
    }

    private var colors: (bg: Color, fg: Color) {
        var hash = 0
        for u in company.lowercased().unicodeScalars {
            hash = (hash &* 31 &+ Int(u.value)) & 0x7FFFFFFF
        }
        return Self.palette[hash % Self.palette.count]
    }

    public var body: some View {
        Text(initial)
            .font(PrefillType.display(size * 0.46))
            .foregroundStyle(colors.fg)
            .frame(width: size, height: size)
            .background(colors.bg)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.27, style: .continuous))
    }
}

public struct PrefillPrimaryButtonStyle: ButtonStyle {
    public var compact: Bool = false

    public init(compact: Bool = false) {
        self.compact = compact
    }

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(PrefillType.body(compact ? 12.5 : 13.5).weight(.semibold))
            .foregroundStyle(PrefillPalette.onFill)
            .padding(.horizontal, compact ? 11 : 14)
            .padding(.vertical, compact ? 6 : 8)
            .background(PrefillPalette.fill.opacity(configuration.isPressed ? 0.88 : 1.0))
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.96 : 1.0)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

public struct PrefillSecondaryButtonStyle: ButtonStyle {
    public var compact: Bool = false

    public init(compact: Bool = false) {
        self.compact = compact
    }

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(PrefillType.body(compact ? 12.5 : 13.5).weight(.medium))
            .foregroundStyle(PrefillPalette.ink)
            .padding(.horizontal, compact ? 10 : 13)
            .padding(.vertical, compact ? 6 : 8)
            .background(PrefillPalette.surfaceSubtle.opacity(configuration.isPressed ? 0.75 : 1.0))
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .stroke(PrefillPalette.rule, lineWidth: 1)
            )
            .scaleEffect(configuration.isPressed ? 0.96 : 1.0)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

public struct PrefillField: View {
    private let placeholder: String
    @Binding private var text: String
    private let icon: String?

    public init(_ placeholder: String, text: Binding<String>, icon: String? = nil) {
        self.placeholder = placeholder
        self._text = text
        self.icon = icon
    }

    public var body: some View {
        HStack(spacing: 7) {
            if let icon {
                Image(systemName: icon)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(PrefillPalette.pencil)
            }
            TextField(placeholder, text: $text)
                .textFieldStyle(.plain)
                .font(PrefillType.body(13.5))
                .foregroundStyle(PrefillPalette.ink)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7.5)
        .background(PrefillPalette.surfaceSubtle)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .stroke(PrefillPalette.rule, lineWidth: 1)
        )
    }
}
