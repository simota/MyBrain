import MyBrainKit
import SwiftUI
import UIKit

@main
@MainActor
struct MyBrainApp: App {
  @State private var model = AppModel()
  @Environment(\.scenePhase) private var scenePhase

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(model)
    }
    .onChange(of: scenePhase, initial: true) { _, phase in
      switch phase {
      case .active:
        model.becameActive()
      case .background:
        model.enteredBackground()
        flushInBackground()
      default:
        break
      }
    }
  }

  /// Gives pending saves a chance to reach the server before the app is suspended. Unsent edits
  /// are on disk regardless and are retried on the next launch.
  private func flushInBackground() {
    let library = model.library
    // Ends the task exactly once, whether the flush finishes or the system expires it first.
    final class Token { var id = UIBackgroundTaskIdentifier.invalid }
    let token = Token()
    let end = {
      guard token.id != .invalid else { return }
      UIApplication.shared.endBackgroundTask(token.id)
      token.id = .invalid
    }
    token.id = UIApplication.shared.beginBackgroundTask(withName: "mybrain.flush") { end() }
    guard token.id != .invalid else { return }
    Task { @MainActor in
      await library.flushAll()
      end()
    }
  }
}

/// Two screens, as on the web: the canvas library, and the open canvas pushed on top of it.
@MainActor
struct RootView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.colorScheme) private var colorScheme

  @State private var path: [String] = []

  var body: some View {
    let library = model.library
    let palette = model.palette(for: colorScheme)
    NavigationStack(path: $path) {
      LibraryView()
        .navigationDestination(for: String.self) { id in
          WorkspaceView(canvasId: id)
            .id(id)
        }
    }
    // The library owns which canvas is open; the navigation path mirrors it both ways.
    .onChange(of: library.activeCanvasId) { _, id in
      let next = id.map { [$0] } ?? []
      if path != next { path = next }
    }
    .onChange(of: path) { _, next in
      if next.isEmpty && library.activeCanvasId != nil { library.goHome() }
    }
    .environment(\.palette, palette)
    .tint(palette.map { Color($0.primary) } ?? .accentColor)
    .preferredColorScheme(model.themeId == AppModel.autoThemeId ? nil : (palette?.isDark == true ? .dark : .light))
  }
}
