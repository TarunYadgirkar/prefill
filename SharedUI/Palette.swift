import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

nonisolated public enum PrefillPalette {
    // Dark values mirror packages/extension/src/ui/tokens.ts. See docs/design-standard.md.
    public static let canvas = dynamic(light: 0xF4F4F3, dark: 0x242424)
    public static let surface = dynamic(light: 0xFFFFFF, dark: 0x2D2D2D)
    public static let surfaceSubtle = dynamic(light: 0xF0F0EF, dark: 0x383838)
    public static let ink = dynamic(light: 0x1C1C1E, dark: 0xF2F2F2)
    public static let pencil = dynamic(light: 0x6E6E73, dark: 0x9B9B9B)
    public static let rule = dynamic(light: 0xE3E3E1, dark: 0x3C3C3C)
    public static let fill = dynamic(light: 0x3A64D0, dark: 0x4F78DD)
    public static let fillSoft = dynamic(light: 0xE7EDFB, dark: 0x2F3850)
    public static let accentText = dynamic(light: 0x2F57C2, dark: 0x93B0F5)
    public static let onFill = dynamic(light: 0xFFFFFF, dark: 0xFFFFFF)
    public static let saved = dynamic(light: 0x2F7A47, dark: 0x8FCB9F)
    public static let savedSoft = dynamic(light: 0xE3F1E6, dark: 0x27342B)
    public static let needsYou = dynamic(light: 0x9A6417, dark: 0xE0B474)
    public static let needsYouSoft = dynamic(light: 0xF6EBD8, dark: 0x3A3022)
    public static let danger = dynamic(light: 0xC0392B, dark: 0xE8877C)
    public static let dangerSoft = dynamic(light: 0xF8E3E0, dark: 0x3D2724)

    public static func dynamic(light: UInt32, dark: UInt32) -> Color {
        #if canImport(UIKit)
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
        #elseif canImport(AppKit)
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            return NSColor(hex: isDark ? dark : light)
        })
        #endif
    }
}

public enum PrefillType {
    public static func display(_ size: CGFloat) -> Font { .system(size: size, weight: .semibold) }
    public static func body(_ size: CGFloat = 15) -> Font { .system(size: size) }
    public static func caption(_ size: CGFloat = 12) -> Font { .system(size: size) }
    public static func mono(_ size: CGFloat = 12) -> Font { .system(size: size, design: .monospaced) }
}

#if canImport(UIKit)
private extension UIColor {
    nonisolated convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}
#elseif canImport(AppKit)
private extension NSColor {
    nonisolated convenience init(hex: UInt32) {
        self.init(
            srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}
#endif
