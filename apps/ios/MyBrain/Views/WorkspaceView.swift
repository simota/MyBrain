import MyBrainKit
import SwiftUI

/// One open canvas: the mind-map canvas, the Thinking Panel (inspector column on iPad, sheet on
/// iPhone), and the editing / export / sync commands. The editor is rebuilt whenever the library
/// replaces the canvas from outside (remote or MCP update, conflict reload), like the web's keyed remount.
@MainActor
struct WorkspaceView: View {
  let canvasId: String
  @Environment(AppModel.self) private var model
  @State private var editor: IdeaMapEditor?
  @State private var editorVersion = -1
  @State private var editorCanvasId: String?

  var body: some View {
    let library = model.library
    Group {
      if let editor, library.activeCanvasId == canvasId {
        WorkspaceContent(canvasId: canvasId, editor: editor)
      } else {
        ProgressView("読み込み中…")
      }
    }
    .onAppear { rebuildIfNeeded() }
    .onChange(of: library.activeDraftVersion) { _, _ in rebuildIfNeeded() }
    .onChange(of: library.activeCanvasId) { _, _ in rebuildIfNeeded() }
  }

  private func rebuildIfNeeded() {
    let library = model.library
    guard library.activeCanvasId == canvasId, let draft = library.activeDraft else { return }
    guard editor == nil || editorVersion != library.activeDraftVersion || editorCanvasId != canvasId else { return }
    let next = IdeaMapEditor(draft: draft)
    let id = canvasId
    next.onDraftChange = { [weak library] draft in library?.storeDraft(draft, for: id) }
    editor = next
    editorVersion = library.activeDraftVersion
    editorCanvasId = canvasId
  }
}

private enum WorkspaceSheet: String, Identifiable {
  case search, export
  var id: String { rawValue }
}

@MainActor
private struct WorkspaceContent: View {
  let canvasId: String
  @Bindable var editor: IdeaMapEditor
  @Environment(AppModel.self) private var model
  @Environment(\.palette) private var palette
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var showPanel = false
  @State private var sheet: WorkspaceSheet?
  @State private var viewport = CanvasViewport()
  @State private var canvasSize = CGSize.zero
  @State private var connectMode = false
  @State private var addPrompt: AddPrompt?
  @State private var newLabel = ""
  @State private var themeText = ""
  @State private var confirmReload = false
  @State private var showDetails = true
  @State private var didInitialFit = false
  @State private var haptic = 0
  @FocusState private var themeFocused: Bool

  private struct AddPrompt: Identifiable {
    let id = UUID()
    let parentId: String?
    /// Set for a standalone node added by double-tapping empty canvas.
    var position: NodePosition?
  }

  var body: some View {
    let library = model.library
    let status = library.status(for: canvasId)
    ZStack {
      MindMapCanvasView(
        editor: editor, viewport: $viewport, connectMode: $connectMode, showDetails: showDetails,
        onOpenPanel: { showPanel = true },
        onAddChild: { parentId in present { newLabel = ""; addPrompt = AddPrompt(parentId: parentId) } },
        onAddStandalone: { position in
          guard editor.hasStarted else { return }
          present {
            newLabel = ""
            addPrompt = AddPrompt(parentId: nil, position: position)
          }
        },
        onSizeChange: { size in
          canvasSize = size
          if !didInitialFit && size.width > 0 {
            didInitialFit = true
            fit()
          }
        }
      )
      .ignoresSafeArea(edges: .bottom)

      if !editor.hasStarted { themePrompt }
    }
    .safeAreaInset(edge: .top, spacing: 0) {
      VStack(spacing: 8) {
        if let error = editor.editingError {
          Banner(text: error, systemImage: "exclamationmark.circle", tint: .red, dismiss: { editor.clearError() })
        }
        statusBanner(status)
        if connectMode {
          Banner(text: "接続先のノードをタップしてください。", systemImage: "link", tint: .purple, dismiss: { connectMode = false })
        }
      }
      .padding(.horizontal)
      .padding(.top, 4)
    }
    .navigationTitle(editor.hasStarted ? editor.theme : "新しい思考実験")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar { toolbarContent(status) }
    .toolbarBackground(.visible, for: .navigationBar, .bottomBar)
    .inspector(isPresented: $showPanel) {
      ThinkingPanelView(editor: editor, canvasId: canvasId, onSelectNode: { id in
        editor.selectNode(id)
        centerOn(id)
      })
      .inspectorColumnWidth(min: 320, ideal: 380, max: 520)
      .presentationDetents([.fraction(0.4), .large])
      .presentationBackgroundInteraction(.enabled(upThrough: .fraction(0.4)))
    }
    .sheet(item: $sheet) { item in
      switch item {
      case .search:
        NodeSearchView(editor: editor) { id in
          editor.selectNode(id)
          centerOn(id)
        }
      case .export:
        ExportView(draft: editor.draft, palette: palette, showDetails: showDetails)
      }
    }
    .alert("ノードを追加", isPresented: Binding(get: { addPrompt != nil }, set: { if !$0 { addPrompt = nil } })) {
      TextField("ノード名", text: $newLabel)
      Button("キャンセル", role: .cancel) { addPrompt = nil }
      Button("追加") {
        if let prompt = addPrompt {
          let added = prompt.position.map { editor.addNode(label: newLabel, at: $0) }
            ?? editor.addChildNode(to: prompt.parentId, label: newLabel)
          if added {
            editor.pendingEditNodeId = nil
            haptic += 1
          }
        }
        addPrompt = nil
      }
    } message: {
      if addPrompt?.position != nil {
        Text("親を持たない独立したノードとして追加します。あとで接続できます。")
      } else {
        Text("「\(editor.node(addPrompt?.parentId ?? editor.selectedNodeId)?.label ?? "")」の子ノードとして追加します。")
      }
    }
    .confirmationDialog("サーバー版を読み込みますか？", isPresented: $confirmReload, titleVisibility: .visible) {
      Button("端末の編集を破棄して読み込む", role: .destructive) { Task { await library.reloadFromServer(canvasId) } }
    } message: {
      Text("この端末の未同期の編集は失われます。残したい場合は「端末版を別キャンバスに保存」を選んでください。")
    }
    .sensoryFeedback(.success, trigger: haptic)
  }

  // MARK: Pieces

  private var themePrompt: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("思考テーマ").font(.headline)
      Text("入力テーマを中心に、思考キャンバスで最初の思考実験を育てます。")
        .font(.subheadline)
        .foregroundStyle(.secondary)
      TextField("例: 社内FAQの自動化", text: $themeText)
        .textFieldStyle(.roundedBorder)
        .focused($themeFocused)
        .submitLabel(.go)
        .onSubmit(startTheme)
        .accessibilityIdentifier("themeField")
      Button("思考実験を始める", action: startTheme)
        .buttonStyle(.borderedProminent)
        .disabled(themeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        .accessibilityIdentifier("startTheme")
    }
    .padding(20)
    .frame(maxWidth: 420)
    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
    .padding()
    .onAppear { themeFocused = true }
  }

  private func startTheme() {
    if editor.startTheme(themeText) {
      haptic += 1
      fit()
    }
  }

  @ViewBuilder private func statusBanner(_ status: SyncStatus) -> some View {
    let library = model.library
    switch status {
    case .conflict:
      VStack(alignment: .leading, spacing: 8) {
        Label("別の更新と競合しました。編集はこの端末に保持しています。", systemImage: "exclamationmark.triangle")
          .font(.footnote)
        HStack {
          Button("端末版を別キャンバスに保存") {
            Task { _ = await library.forkConflictedCanvas(canvasId) }
          }
          Button("サーバー版を読み込む") { present { confirmReload = true } }
        }
        .buttonStyle(.bordered)
        .font(.footnote)
      }
      .padding(12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Color.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 12))
    case .invalid:
      Banner(text: "保存データの形式を確認してください。編集内容は保持しています。修正するまで再送を停止しています。", systemImage: "exclamationmark.octagon", tint: .red, dismiss: nil)
    case .tooLarge:
      Banner(text: "キャンバス全体の保存上限（8 MiB）を超えました。「出力」からJSONを保存し、本文を短くしてください。", systemImage: "exclamationmark.octagon", tint: .red, dismiss: nil)
    case .unauthorized:
      Banner(text: "サーバーの認証に失敗しました。編集は端末に保存されています。設定でトークンを確認してください。", systemImage: "lock", tint: .orange, dismiss: nil)
    default:
      EmptyView()
    }
  }

  @ToolbarContentBuilder private func toolbarContent(_ status: SyncStatus) -> some ToolbarContent {
    let library = model.library
    ToolbarItemGroup(placement: .topBarTrailing) {
      Button { Task { await library.syncActiveCanvas() } } label: {
        Label(status.label, systemImage: status.symbol)
      }
      .accessibilityLabel("同期状態: \(status.label)。タップで今すぐ同期")
      .disabled(!editor.hasStarted)
      Menu {
        Button { if editor.autoLayout(options: AutoLayoutOptions(showDetails: showDetails)) { fit() } } label: {
          Label("ノードを整列", systemImage: "circle.grid.cross")
        }
        Button(action: fit) { Label("全体を表示", systemImage: "arrow.up.left.and.arrow.down.right") }
        Toggle(isOn: $showDetails) { Label("ノードの詳細を表示", systemImage: "list.bullet.rectangle") }
        Divider()
        Button { present { sheet = .search } } label: { Label("検索・アウトライン", systemImage: "magnifyingglass") }
        Button { present { sheet = .export } } label: { Label("出力", systemImage: "square.and.arrow.up") }
      } label: {
        Label("その他", systemImage: "ellipsis.circle")
      }
      .disabled(!editor.hasStarted)
    }
    ToolbarItemGroup(placement: .bottomBar) {
      Button { editor.undo() } label: { Label("元に戻す", systemImage: "arrow.uturn.backward") }
        .disabled(!editor.canUndo)
        .keyboardShortcut("z", modifiers: .command)
      Button { editor.redo() } label: { Label("やり直し", systemImage: "arrow.uturn.forward") }
        .disabled(!editor.canRedo)
        .keyboardShortcut("z", modifiers: [.command, .shift])
      Spacer()
      Button { connectMode.toggle() } label: {
        Label("接続を作成", systemImage: connectMode ? "link.circle.fill" : "link")
      }
      .disabled(!editor.hasStarted)
      Button { present { newLabel = ""; addPrompt = AddPrompt(parentId: nil) } } label: {
        Label("子ノードを追加", systemImage: "plus.circle.fill")
      }
      .disabled(!editor.hasStarted)
      .keyboardShortcut("n", modifiers: .command)
      .accessibilityIdentifier("addChild")
      Spacer()
      Button { showPanel.toggle() } label: { Label("Thinking Panel", systemImage: "sidebar.right") }
        .disabled(!editor.hasStarted)
        .accessibilityIdentifier("togglePanel")
    }
  }

  /// On iPhone the Thinking Panel is itself a sheet, and UIKit refuses a second presentation from
  /// the same view; close the panel first, then present once its dismissal has finished.
  private func present(_ action: @escaping () -> Void) {
    guard showPanel && sizeClass != .regular else { action(); return }
    showPanel = false
    Task { @MainActor in
      try? await Task.sleep(nanoseconds: 450_000_000)
      action()
    }
  }

  private func fit() {
    guard canvasSize.width > 0 else { return }
    withAnimation(.snappy) {
      viewport = CanvasMetrics.fit(editor.nodes, in: canvasSize.width, canvasSize.height, showDetails: showDetails)
    }
  }

  private func centerOn(_ id: String) {
    guard let node = editor.node(id), canvasSize.width > 0 else { return }
    withAnimation(.snappy) {
      viewport = CanvasMetrics.center(node, in: viewport, width: canvasSize.width, height: canvasSize.height)
    }
  }
}

@MainActor
struct Banner: View {
  let text: String
  let systemImage: String
  let tint: Color
  let dismiss: (() -> Void)?

  var body: some View {
    HStack(alignment: .top) {
      Label(text, systemImage: systemImage)
        .font(.footnote)
        .frame(maxWidth: .infinity, alignment: .leading)
      if let dismiss {
        Button(action: dismiss) { Image(systemName: "xmark") }
          .accessibilityLabel("閉じる")
      }
    }
    .padding(12)
    .background(tint.opacity(0.15), in: RoundedRectangle(cornerRadius: 12))
  }
}
