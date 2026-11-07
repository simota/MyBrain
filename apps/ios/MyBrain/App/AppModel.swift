import Foundation
import MyBrainKit
import Observation
import SwiftUI

/// Holds the API client the library reads on every request, so settings changes apply at once.
final class ClientBox: @unchecked Sendable {
  private let lock = NSLock()
  private var value: MyBrainAPIClient?

  var client: MyBrainAPIClient? {
    get { lock.lock(); defer { lock.unlock() }; return value }
    set { lock.lock(); value = newValue; lock.unlock() }
  }
}

/// App-wide state: connection settings (URL in UserDefaults, token in the Keychain), the colour
/// theme, the canvas library, the live `maps_changed` subscription and the background retry loop.
@MainActor
@Observable
final class AppModel {
  static let autoThemeId = "auto"

  private(set) var baseURLString: String
  private(set) var hasToken: Bool
  var themeId: String {
    didSet { UserDefaults.standard.set(themeId, forKey: ServerSettings.themeKey) }
  }
  let themes: [ColorTheme]
  let library: CanvasLibrary

  @ObservationIgnored private let tokenStore: TokenStore
  @ObservationIgnored private let clientBox: ClientBox
  @ObservationIgnored private var subscription: MapEventSubscription?
  @ObservationIgnored private var retryTask: Task<Void, Never>?

  /// UI tests launch with `-MyBrainUITests`: isolated temporary storage, no Keychain, and an
  /// unreachable server so runs are deterministic and never touch real data.
  static var isUITest: Bool { ProcessInfo.processInfo.arguments.contains("-MyBrainUITests") }

  convenience init() {
    if AppModel.isUITest {
      let directory = FileManager.default.temporaryDirectory.appendingPathComponent("mybrain-uitests", isDirectory: true)
      if ProcessInfo.processInfo.arguments.contains("-MyBrainUITestsReset") { try? FileManager.default.removeItem(at: directory) }
      self.init(tokenStore: InMemoryTokenStore(), defaults: UserDefaults(suiteName: "mybrain.uitests") ?? .standard,
                storageDirectory: directory, baseURLOverride: "http://127.0.0.1:9")
    } else {
      self.init(tokenStore: KeychainTokenStore(), defaults: .standard, storageDirectory: FileCanvasStorage.defaultDirectory(), baseURLOverride: nil)
    }
  }

  init(tokenStore: TokenStore, defaults: UserDefaults, storageDirectory: URL, baseURLOverride: String?) {
    self.tokenStore = tokenStore
    let storedURL = baseURLOverride ?? defaults.string(forKey: ServerSettings.baseURLKey) ?? ServerSettings.defaultBaseURL
    baseURLString = storedURL
    hasToken = !(tokenStore.readToken() ?? "").isEmpty
    themeId = defaults.string(forKey: ServerSettings.themeKey) ?? AppModel.autoThemeId
    themes = AppModel.loadThemes()
    let box = ClientBox()
    clientBox = box
    box.client = AppModel.makeClient(baseURL: storedURL, token: tokenStore.readToken())
    library = CanvasLibrary(storage: FileCanvasStorage(directory: storageDirectory), client: { box.client })
  }

  private static func loadThemes() -> [ColorTheme] {
    guard let url = Bundle.main.url(forResource: "design_tokens", withExtension: "json"),
          let data = try? Data(contentsOf: url) else { return [] }
    return ThemeCatalog.load(tokensJSON: data)
  }

  private static func makeClient(baseURL: String, token: String?) -> MyBrainAPIClient? {
    guard case .success(let url) = ServerSettings.validateBaseURL(baseURL) else { return nil }
    let value = token
    return MyBrainAPIClient(baseURL: url, tokenProvider: { value })
  }

  // MARK: Theme

  func palette(for colorScheme: ColorScheme) -> ThemePalette? {
    let id = themeId == AppModel.autoThemeId ? (colorScheme == .dark ? "dark" : "default") : themeId
    return (themes.first { $0.id == id } ?? themes.first)?.palette
  }

  // MARK: Connection settings

  /// Probes a candidate configuration without saving it.
  func testConnection(baseURL: String, token: String?) async -> Result<ServerHealth, ServerURLValidationError> {
    switch ServerSettings.validateBaseURL(baseURL) {
    case .failure(let error): return .failure(error)
    case .success(let url):
      let value = token?.isEmpty == false ? token : tokenStore.readToken()
      return .success(await MyBrainAPIClient(baseURL: url, tokenProvider: { value }).health())
    }
  }

  /// Saves the URL and, when `token` is non-nil, replaces the stored token ("" removes it).
  func saveSettings(baseURL: String, token: String?) async -> ServerURLValidationError? {
    let trimmed = baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
    if case .failure(let error) = ServerSettings.validateBaseURL(trimmed) { return error }
    UserDefaults.standard.set(trimmed, forKey: ServerSettings.baseURLKey)
    baseURLString = trimmed
    if let token {
      tokenStore.writeToken(token.trimmingCharacters(in: .whitespacesAndNewlines))
    }
    hasToken = !(tokenStore.readToken() ?? "").isEmpty
    clientBox.client = AppModel.makeClient(baseURL: trimmed, token: tokenStore.readToken())
    let box = clientBox
    await library.reconfigure(client: { box.client })
    restartSubscription()
    return nil
  }

  // MARK: Lifecycle

  func becameActive() {
    restartSubscription()
    if retryTask == nil {
      retryTask = Task { [weak self] in
        while !Task.isCancelled {
          try? await Task.sleep(nanoseconds: 5_000_000_000)
          guard let self, !Task.isCancelled else { return }
          if self.library.hasPendingWork { await self.library.retryPending() }
        }
      }
    }
    Task { await library.retryPending() }
  }

  func enteredBackground() {
    subscription?.cancel()
    subscription = nil
    retryTask?.cancel()
    retryTask = nil
  }

  private func restartSubscription() {
    subscription?.cancel()
    let box = clientBox
    let library = library
    subscription = MapEventSubscription(client: { box.client }) { event in
      Task { @MainActor in await library.handle(event) }
    }
  }
}

extension Color {
  init(_ color: RGBAColor) {
    self.init(.sRGB, red: color.red, green: color.green, blue: color.blue, opacity: color.alpha)
  }
}

/// Theme palette available to every view (falls back to system colours when tokens are missing).
struct PaletteKey: EnvironmentKey {
  static let defaultValue: ThemePalette? = nil
}

extension EnvironmentValues {
  var palette: ThemePalette? {
    get { self[PaletteKey.self] }
    set { self[PaletteKey.self] = newValue }
  }
}

extension SyncStatus {
  var label: String {
    switch self {
    case .idle: return "未同期"
    case .syncing: return "保存中…"
    case .synced: return "同期済み"
    case .failed: return "オフライン（端末に保存済み）"
    case .conflict: return "競合"
    case .unconfigured: return "端末のみ"
    case .invalid: return "形式エラー"
    case .tooLarge: return "容量超過"
    case .unauthorized: return "認証エラー"
    }
  }

  var symbol: String {
    switch self {
    case .idle: return "circle.dashed"
    case .syncing: return "arrow.triangle.2.circlepath"
    case .synced: return "checkmark.icloud"
    case .failed: return "icloud.slash"
    case .conflict: return "exclamationmark.triangle"
    case .unconfigured: return "iphone"
    case .invalid, .tooLarge: return "exclamationmark.octagon"
    case .unauthorized: return "lock.trianglebadge.exclamationmark"
    }
  }
}
