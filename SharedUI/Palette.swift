import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

nonisolated public enum PrefillPalette {
    // Dark values mirror packages/extension/src/ui/tokens.ts; light is the same bone/ink pair inverted.
    public static let canvas = dynamic(light: 0xF2EFE6, dark: 0x232220)
    public static let surface = dynamic(light: 0xFBF9F3, dark: 0x1B1A18)
    public static let surfaceSubtle = dynamic(light: 0xE9E5DA, dark: 0x2A2926)
    public static let ink = dynamic(light: 0x1B1A18, dark: 0xF2EFE6)
    public static let pencil = dynamic(light: 0x6B675E, dark: 0xA39F95)
    public static let rule = dynamic(light: 0xDAD5C8, dark: 0x34322E)
    public static let fill = dynamic(light: 0x1B1A18, dark: 0xF2EFE6)
    public static let fillSoft = dynamic(light: 0xE6E2D6, dark: 0x2C2B28)
    public static let accentText = dynamic(light: 0x1B1A18, dark: 0xF2EFE6)
    public static let onFill = dynamic(light: 0xF2EFE6, dark: 0x1B1A18)
    public static let saved = dynamic(light: 0x3F7A52, dark: 0xA8CDB1)
    public static let savedSoft = dynamic(light: 0xE3EDE2, dark: 0x26302A)
    public static let needsYou = dynamic(light: 0x9A6A2B, dark: 0xD9AE78)
    public static let needsYouSoft = dynamic(light: 0xF3E8D6, dark: 0x33291F)
    public static let danger = dynamic(light: 0xB5493E, dark: 0xE48C82)
    public static let dangerSoft = dynamic(light: 0xF6E2DE, dark: 0x3A2522)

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
    public static func display(_ size: CGFloat) -> Font { .custom("Iowan Old Style", size: size).weight(.bold) }
    public static func body(_ size: CGFloat = 15) -> Font { .custom("Iowan Old Style", size: size) }
    public static func mono(_ size: CGFloat = 12) -> Font { .custom("Spline Sans Mono", size: size) }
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
