// swift-tools-version:5.9
// MyBrainKit holds every platform-independent part of the iOS app (models, validation, domain
// logic, REST/SSE client, save queue, local storage, sync engine) so it builds and tests with
// `swift test` on macOS and Linux. SwiftUI views live in the Xcode app target (../MyBrain).
import PackageDescription

let package = Package(
  name: "MyBrainKit",
  defaultLocalization: "ja",
  platforms: [.iOS(.v17), .macOS(.v14)],
  products: [
    .library(name: "MyBrainKit", targets: ["MyBrainKit"]),
  ],
  targets: [
    .target(name: "MyBrainKit"),
    .testTarget(name: "MyBrainKitTests", dependencies: ["MyBrainKit"], exclude: ["Fixtures"]),
  ]
)
