import Foundation
#if canImport(Security)
import Security
#endif

// Connection settings. The base URL is not secret and lives in UserDefaults; the bearer token
// (the backend's `IDEAMAP_LOCAL_API_TOKEN` or a signed `v1.*` token) lives only in the Keychain,
// is never logged, and is never bundled with the app.

public protocol TokenStore: AnyObject {
  func readToken() -> String?
  @discardableResult func writeToken(_ token: String?) -> Bool
}

public final class InMemoryTokenStore: TokenStore {
  private var token: String?
  public init(token: String? = nil) { self.token = token }
  public func readToken() -> String? { token }
  public func writeToken(_ token: String?) -> Bool { self.token = token; return true }
}

#if canImport(Security)
public final class KeychainTokenStore: TokenStore {
  private let service: String
  private let account: String

  public init(service: String = "jp.mybrain.ios.api-token", account: String = "default") {
    self.service = service
    self.account = account
  }

  private var baseQuery: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
  }

  public func readToken() -> String? {
    var query = baseQuery
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  @discardableResult public func writeToken(_ token: String?) -> Bool {
    SecItemDelete(baseQuery as CFDictionary)
    guard let token, !token.isEmpty else { return true }
    var query = baseQuery
    query[kSecValueData as String] = Data(token.utf8)
    // Device-only: the token is bound to a local server and must not migrate via backups.
    query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
  }
}
#endif

public enum ServerURLValidationError: Error, Equatable, Sendable {
  case empty, malformed, unsupportedScheme, insecureRemote

  public var message: String {
    switch self {
    case .empty: return "サーバーURLを入力してください。"
    case .malformed: return "URLの形式を確認してください（例: http://localhost:8787）。"
    case .unsupportedScheme: return "http または https のURLを指定してください。"
    case .insecureRemote: return "インターネット上のサーバーには https を使用してください。http はローカルネットワークのみ使用できます。"
    }
  }
}

public enum ServerSettings {
  public static let baseURLKey = "mybrain.server.baseURL"
  public static let themeKey = "mybrain.colorTheme"
  public static let defaultBaseURL = "http://localhost:8787"

  /// Accepts https anywhere and plain http only for local-network hosts, mirroring the app's ATS
  /// policy (`NSAllowsLocalNetworking`), so a token is never sent in clear text over the internet.
  public static func validateBaseURL(_ raw: String) -> Result<URL, ServerURLValidationError> {
    let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.isEmpty else { return .failure(.empty) }
    guard let url = URL(string: value), let scheme = url.scheme?.lowercased(), let host = url.host, !host.isEmpty else {
      return .failure(.malformed)
    }
    guard scheme == "http" || scheme == "https" else { return .failure(.unsupportedScheme) }
    if url.query != nil || url.fragment != nil { return .failure(.malformed) }
    if scheme == "http" && !isLocalHost(host) { return .failure(.insecureRemote) }
    return .success(url)
  }

  public static func isLocalHost(_ rawHost: String) -> Bool {
    let host = rawHost.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    if host.contains(":") {
      // IPv6 literal: loopback, link-local (fe80::/10) or unique-local (fc00::/7).
      return host == "::1" || host.hasPrefix("fe80:") || host.hasPrefix("fc") || host.hasPrefix("fd")
    }
    let parts = host.split(separator: ".", omittingEmptySubsequences: false)
    let octets = parts.compactMap { Int($0) }
    if parts.count == 4, octets.count == 4, octets.allSatisfy({ (0...255).contains($0) }) {
      switch (octets[0], octets[1]) {
      case (127, _), (10, _), (192, 168), (169, 254): return true
      case (172, let second) where (16...31).contains(second): return true
      default: return false
      }
    }
    return host == "localhost" || host.hasSuffix(".local")
  }
}
