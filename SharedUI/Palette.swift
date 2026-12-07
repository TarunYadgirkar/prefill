import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

nonisolated public enum PrefillPalette {
    public static let canvas = dynamic(light: 0xF4F4F1, dark: 0x1A1C1E)
    public static let surface = dynamic(light: 0xFFFFFF, dark: 0x222528)
    public static let ink = dynamic(light: 0x16181A, dark: 0xECEDE8)
    public static let pencil = dynamic(light: 0x5C6166, dark: 0x9BA1A6)
    public static let rule = dynamic(light: 0xDEDED8, dark: 0x2E3235)
    public static let fill = dynamic(light: 0xFFDD33, dark: 0xF5D547)
    public static let onFill = Color(red: 22.0 / 255.0, green: 24.0 / 255.0, blue: 26.0 / 255.0)
    public static let saved = dynamic(light: 0x1F7A4A, dark: 0x6CCB8E)
    public static let needsYou = dynamic(light: 0xB85C00, dark: 0xF2A04A)
    public static let danger = dynamic(light: 0xC4321F, dark: 0xFF7A66)

    private static func dynamic(light: UInt32, dark: UInt32) -> Color {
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
