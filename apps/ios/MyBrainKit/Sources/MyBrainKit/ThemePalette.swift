import Foundation

// Color themes projected from apps/web/design_tokens.json (the single source of truth shared with the
// web's `cssVars`). The app bundles that same JSON file; this type decodes the palette keys the iOS
// UI needs. Theme ids/labels mirror apps/web/src/theme/themes.ts.

public struct RGBAColor: Equatable, Sendable {
  public var red: Double
  public var green: Double
  public var blue: Double
  public var alpha: Double

  /// Parses `#RRGGBB`, `#RGB` and `rgba(r, g, b, a)` / `rgb(r, g, b)` as used in the tokens.
  public init?(css raw: String) {
    let value = raw.trimmingCharacters(in: .whitespaces)
    if value.hasPrefix("#") {
      var hex = String(value.dropFirst())
      if hex.count == 3 { hex = hex.map { "\($0)\($0)" }.joined() }
      guard hex.count == 6, let number = UInt32(hex, radix: 16) else { return nil }
      red = Double((number >> 16) & 0xFF) / 255
      green = Double((number >> 8) & 0xFF) / 255
      blue = Double(number & 0xFF) / 255
      alpha = 1
      return
    }
    guard let open = value.firstIndex(of: "("), value.hasSuffix(")") else { return nil }
    let parts = value[value.index(after: open)..<value.index(before: value.endIndex)]
      .split(separator: ",").map { Double($0.trimmingCharacters(in: .whitespaces)) }
    guard parts.count == 3 || parts.count == 4, parts.allSatisfy({ $0 != nil }) else { return nil }
    red = parts[0]! / 255
    green = parts[1]! / 255
    blue = parts[2]! / 255
    alpha = parts.count == 4 ? parts[3]! : 1
  }
}

public struct ThemePalette: Equatable, Sendable {
  public var background: RGBAColor
  public var surface: RGBAColor
  public var textPrimary: RGBAColor
  public var textSecondary: RGBAColor
  public var textMuted: RGBAColor
  public var border: RGBAColor
  public var primary: RGBAColor
  public var primarySoft: RGBAColor
  public var success: RGBAColor
  public var warning: RGBAColor
  public var danger: RGBAColor
  public var purple: RGBAColor
  public var connectorStroke: RGBAColor
  public var connectorActive: RGBAColor
  public var connectorCustom: RGBAColor
  public var depthStrokes: [RGBAColor]
  public var isDark: Bool

  init?(_ dict: [String: Any], fallback: ThemePalette? = nil) {
    func color(_ key: String) -> RGBAColor? { (dict[key] as? String).flatMap(RGBAColor.init(css:)) }
    let connector = dict["connector"] as? [String: Any] ?? [:]
    func connectorColor(_ key: String) -> RGBAColor? { (connector[key] as? String).flatMap(RGBAColor.init(css:)) }
    guard let background = color("background") ?? fallback?.background,
          let surface = color("surface") ?? fallback?.surface,
          let textPrimary = color("textPrimary") ?? fallback?.textPrimary,
          let textSecondary = color("textSecondary") ?? fallback?.textSecondary,
          let textMuted = color("textMuted") ?? fallback?.textMuted,
          let border = color("border") ?? fallback?.border,
          let primary = color("primary") ?? fallback?.primary,
          let primarySoft = color("primarySoft") ?? fallback?.primarySoft,
          let success = color("success") ?? fallback?.success,
          let warning = color("warning") ?? fallback?.warning,
          let danger = color("danger") ?? fallback?.danger,
          let purple = color("purple") ?? fallback?.purple,
          let stroke = connectorColor("stroke") ?? fallback?.connectorStroke,
          let active = connectorColor("activeStroke") ?? fallback?.connectorActive,
          let custom = connectorColor("customStroke") ?? fallback?.connectorCustom else { return nil }
    self.background = background
    self.surface = surface
    self.textPrimary = textPrimary
    self.textSecondary = textSecondary
    self.textMuted = textMuted
    self.border = border
    self.primary = primary
    self.primarySoft = primarySoft
    self.success = success
    self.warning = warning
    self.danger = danger
    self.purple = purple
    connectorStroke = stroke
    connectorActive = active
    connectorCustom = custom
    let depth = (connector["depthStrokes"] as? [String])?.compactMap(RGBAColor.init(css:)) ?? []
    depthStrokes = depth.isEmpty ? (fallback?.depthStrokes ?? [active]) : depth
    // Relative luminance of the background decides light/dark system chrome.
    isDark = 0.2126 * background.red + 0.7152 * background.green + 0.0722 * background.blue < 0.5
  }

  public func tone(_ tone: NodeTone) -> RGBAColor {
    switch tone {
    case .green: return success
    case .purple: return purple
    case .amber: return warning
    case .blue: return primary
    case .danger: return danger
    case .default: return textMuted
    }
  }
}

public struct ColorTheme: Identifiable, Equatable, Sendable {
  public var id: String
  public var label: String
  public var palette: ThemePalette
}

public enum ThemeCatalog {
  public static let order: [(id: String, label: String)] = [
    ("default", "Default"), ("dark", "Dark"), ("ocean", "Ocean"), ("forest", "Forest"), ("paper", "ペーパー"),
    ("postit", "Post-it"), ("whiteboard", "ホワイトボード"), ("blackboard", "黒板"), ("ascii", "ASCII"), ("eink", "E-ink"),
    ("hacker", "Hacker"), ("sticky", "付箋ボード"),
  ]

  /// Decodes `design_tokens.json`. `default` is the base `colors` palette; named themes override it.
  public static func load(tokensJSON data: Data) -> [ColorTheme] {
    guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let colors = root["colors"] as? [String: Any], let base = ThemePalette(colors) else { return [] }
    let themes = root["themes"] as? [String: Any] ?? [:]
    return order.compactMap { item in
      if item.id == "default" { return ColorTheme(id: item.id, label: item.label, palette: base) }
      guard let dict = themes[item.id] as? [String: Any], let palette = ThemePalette(dict, fallback: base) else { return nil }
      return ColorTheme(id: item.id, label: item.label, palette: palette)
    }
  }
}
