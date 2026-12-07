import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

nonisolated public enum PrefillPalette {
    public static let canvas = dynamic(light: 0xF4F7FB, dark: 0x0D121B)
    public static let surface = dynamic(light: 0xFFFFFF, dark: 0x151C28)
    public static let surfaceSubtle = dynamic(light: 0xEBF0F8, dark: 0x1E2738)
    public static let ink = dynamic(light: 0x0E1726, dark: 0xEEF3FA)
    public static let pencil = dynamic(light: 0x526075, dark: 0x8D9CB3)
    public static let rule = dynamic(light: 0xDCE4F0, dark: 0x242F42)
    public static let fill = dynamic(light: 0x1B5CFF, dark: 0x2B66FF)
    public static let fillSoft = dynamic(light: 0xE8F0FF, dark: 0x192948)
    public static let accentText = dynamic(light: 0x164CE0, dark: 0x75A3FF)
    public static let onFill = Color.white
    public static let saved = dynamic(light: 0x0E8A58, dark: 0x3DD696)
    public static let savedSoft = dynamic(light: 0xE6F7EF, dark: 0x112E24)
    public static let needsYou = dynamic(light: 0xC45A00, dark: 0xF5A54A)
    public static let needsYouSoft = dynamic(light: 0xFFF2E5, dark: 0x332211)
    public static let danger = dynamic(light: 0xCC2936, dark: 0xFF6B74)
    public static let dangerSoft = dynamic(light: 0xFDECEF, dark: 0x36171C)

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
    public static func display(_ size: CGFloat) -> Font { .custom("Funnel Display", size: size).weight(.bold) }
    public static func body(_ size: CGFloat = 15) -> Font { .custom("Funnel Sans", size: size) }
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
