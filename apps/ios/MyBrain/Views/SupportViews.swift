import MyBrainKit
import SwiftUI
import UIKit

// MARK: - Search / outline

/// Searchable outline of every node (also the VoiceOver-friendly way to traverse the map).
@MainActor
struct NodeSearchView: View {
  let editor: IdeaMapEditor
  let onSelect: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var query = ""

  var body: some View {
    let depths = computeNodeDepths(editor.nodes)
    let results = editor.search(query)
    NavigationStack {
      List {
        if results.isEmpty {
          ContentUnavailableView.search(text: query)
        }
        ForEach(results) { node in
          Button {
            onSelect(node.id)
            dismiss()
          } label: {
            HStack(spacing: 8) {
              Text(deriveNodeDisplayMarker(node).icon)
              VStack(alignment: .leading) {
                Text(node.label).foregroundStyle(.primary)
                if let description = node.description, !description.isEmpty {
                  Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
              }
              Spacer()
              if node.id == editor.selectedNodeId { Image(systemName: "checkmark").foregroundStyle(.tint) }
            }
            .padding(.leading, query.isEmpty ? CGFloat(min(depths[node.id] ?? 0, 6)) * 14 : 0)
          }
          .accessibilityLabel("\(node.label)、階層 \(depths[node.id] ?? 0)")
        }
      }
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "実験案名で検索")
      .navigationTitle("検索・アウトライン")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
    }
  }
}

// MARK: - Export

/// "出力": Markdown (share/copy), re-importable `ideamap.export.v1` JSON, and a PNG image.
@MainActor
struct ExportView: View {
  let draft: LocalIdeaMapDraft
  let palette: ThemePalette?
  let showDetails: Bool
  @Environment(\.dismiss) private var dismiss
  @State private var jsonURL: URL?
  @State private var pngURL: URL?
  @State private var copied = false
  @State private var failure: String?

  var body: some View {
    let markdown = buildExportMarkdown(draft)
    NavigationStack {
      Form {
        Section {
          ShareLink(item: markdown, subject: Text(draft.theme), preview: SharePreview("\(draft.theme).md")) {
            Label("Markdownを共有", systemImage: "doc.plaintext")
          }
          Button {
            UIPasteboard.general.string = markdown
            copied = true
          } label: {
            Label(copied ? "コピーしました" : "Markdownをコピー", systemImage: copied ? "checkmark" : "doc.on.doc")
          }
        } header: {
          Text("Markdown")
        } footer: {
          Text("マップの親子ツリー、選択ノードの本文、未実験の問いと次の実験アクションを含みます。")
        }
        Section {
          if let jsonURL {
            ShareLink(item: jsonURL) { Label("JSONを共有・保存", systemImage: "curlybraces") }
          } else {
            ProgressView()
          }
        } header: {
          Text("JSON")
        } footer: {
          Text("再取り込みできる ideamap.export.v1 データとして保存します（Web・デスクトップ版と共通）。")
        }
        Section {
          if let pngURL {
            ShareLink(item: pngURL) { Label("PNG画像を共有・保存", systemImage: "photo") }
          } else {
            ProgressView()
          }
        } header: {
          Text("PNG")
        } footer: {
          Text("キャンバス全体を高解像度の画像として書き出します。")
        }
        if let failure {
          Section { Text(failure).foregroundStyle(.red) }
        }
      }
      .navigationTitle("出力")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完了") { dismiss() } } }
      .task { prepareFiles() }
    }
  }

  private var baseName: String {
    let invalid = CharacterSet(charactersIn: "/\\:?%*|\"<>").union(.newlines).union(.controlCharacters)
    let cleaned = draft.theme.components(separatedBy: invalid).joined(separator: "_").trimmingCharacters(in: .whitespaces)
    return String((cleaned.isEmpty ? "mybrain" : cleaned).prefix(60))
  }

  private func exportDirectory() throws -> URL {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("export", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
  }

  @MainActor private func prepareFiles() {
    do {
      let directory = try exportDirectory()
      let json = directory.appendingPathComponent("\(baseName).json")
      try encodeIdeaMapExport(draft).write(to: json, options: [.atomic, .completeFileProtection])
      jsonURL = json
      let renderer = ImageRenderer(content: MapSnapshotView(draft: draft, showDetails: showDetails).environment(\.palette, palette))
      let size = MapSnapshotView.size(of: draft, showDetails: showDetails)
      renderer.scale = min(2, 4096 / max(size.width, size.height, 1))
      if let image = renderer.uiImage, let data = image.pngData() {
        let png = directory.appendingPathComponent("\(baseName).png")
        try data.write(to: png, options: [.atomic, .completeFileProtection])
        pngURL = png
      } else {
        failure = "画像を書き出せませんでした。"
      }
    } catch {
      failure = "出力ファイルを作成できませんでした。"
    }
  }
}

/// Static rendering of the whole map at 1× for the PNG export.
@MainActor
struct MapSnapshotView: View {
  let draft: LocalIdeaMapDraft
  let showDetails: Bool
  @Environment(\.palette) private var palette
  static let padding = 32.0

  struct Segment {
    let from: CGPoint
    let to: CGPoint
    let custom: Bool
  }

  static func segments(_ draft: LocalIdeaMapDraft, frames: [String: ScreenRect], viewport: CanvasViewport) -> [Segment] {
    func center(_ id: String) -> CGPoint? {
      guard let frame = frames[id] else { return nil }
      let point = viewport.toScreen(ScreenPoint(x: frame.midX, y: frame.midY))
      return CGPoint(x: point.x, y: point.y)
    }
    let treePairs: [(String, String, Bool)] = draft.nodes.compactMap { node in node.parentId.map { ($0, node.id, false) } }
    let customPairs: [(String, String, Bool)] = draft.connections.map { ($0.sourceNodeId, $0.targetNodeId, true) }
    return (treePairs + customPairs).compactMap { source, target, custom in
      guard let from = center(source), let to = center(target) else { return nil }
      return Segment(from: from, to: to, custom: custom)
    }
  }

  static func size(of draft: LocalIdeaMapDraft, showDetails: Bool) -> CGSize {
    let bounds = CanvasMetrics.contentBounds(draft.nodes, showDetails: showDetails) ?? ScreenRect(x: 0, y: 0, width: 200, height: 100)
    return CGSize(width: bounds.width + padding * 2, height: bounds.height + padding * 2)
  }

  var body: some View {
    let bounds = CanvasMetrics.contentBounds(draft.nodes, showDetails: showDetails) ?? ScreenRect(x: 0, y: 0, width: 200, height: 100)
    let viewport = CanvasViewport(offsetX: MapSnapshotView.padding - bounds.x, offsetY: MapSnapshotView.padding - bounds.y, zoom: 1)
    let frames = Dictionary(draft.nodes.map { ($0.id, CanvasMetrics.contentFrame(for: $0, showDetails: showDetails)) }, uniquingKeysWith: { first, _ in first })
    let depths = computeNodeDepths(draft.nodes)
    let size = MapSnapshotView.size(of: draft, showDetails: showDetails)
    let segments = MapSnapshotView.segments(draft, frames: frames, viewport: viewport)
    let customColor = palette.map { Color($0.connectorCustom) } ?? .purple
    let treeColor = palette.map { Color($0.connectorStroke) } ?? .gray
    ZStack(alignment: .topLeading) {
      Rectangle().fill(palette.map { Color($0.background) } ?? .white)
      Canvas { context, _ in
        for segment in segments {
          var path = Path()
          let midX = (segment.from.x + segment.to.x) / 2
          path.move(to: segment.from)
          path.addCurve(to: segment.to, control1: CGPoint(x: midX, y: segment.from.y), control2: CGPoint(x: midX, y: segment.to.y))
          context.stroke(path, with: .color(segment.custom ? customColor : treeColor),
                         style: StrokeStyle(lineWidth: segment.custom ? 3 : 2.4, dash: segment.custom ? [8, 3.5] : []))
        }
      }
      ForEach(draft.nodes) { node in
        if let frame = frames[node.id] {
          NodeCardView(node: node, width: frame.width, height: frame.height, selected: false, root: isRootNode(node),
                       depth: depths[node.id] ?? 0, showDetails: showDetails, mcpCount: 0, dragging: false)
            .position(x: frame.midX + viewport.offsetX, y: frame.midY + viewport.offsetY)
        }
      }
    }
    .frame(width: size.width, height: size.height)
  }
}

// MARK: - Settings

/// Connection and appearance settings. The token is write-only from the UI: it is stored in the
/// Keychain and never displayed again.
@MainActor
struct SettingsView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var urlText = ""
  @State private var tokenText = ""
  @State private var removeToken = false
  @State private var testResult: String?
  @State private var validation: String?
  @State private var working = false

  var body: some View {
    @Bindable var model = model
    NavigationStack {
      Form {
        Section {
          TextField("http://localhost:8787", text: $urlText)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .textContentType(.URL)
            .accessibilityLabel("サーバーURL")
          SecureField(model.hasToken ? "保存済み（変更する場合のみ入力）" : "APIトークン", text: $tokenText)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .accessibilityLabel("APIトークン")
          if model.hasToken {
            Toggle("保存済みトークンを削除", isOn: $removeToken)
          }
        } header: {
          Text("サーバー接続")
        } footer: {
          Text("MyBrainのローカルAPI（apps/server-rs）のURLと、IDEAMAP_LOCAL_API_TOKEN などのトークンを指定します。トークンはこの端末のキーチェーンにのみ保存されます。http はローカルネットワークでのみ使用できます。")
        }
        Section {
          Button {
            Task { await test() }
          } label: {
            HStack {
              Text("接続をテスト")
              if working { Spacer(); ProgressView() }
            }
          }
          .disabled(working)
          if let testResult { Text(testResult).font(.footnote) }
          if let validation { Text(validation).font(.footnote).foregroundStyle(.red) }
        }
        Section("カラーテーマ") {
          Picker("カラーテーマ", selection: $model.themeId) {
            Text("システムに合わせる").tag(AppModel.autoThemeId)
            ForEach(model.themes) { theme in Text(theme.label).tag(theme.id) }
          }
          .pickerStyle(.navigationLink)
        }
        Section {
          LabeledContent("バージョン", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "-")
          Text("思考テーマやメモは、この端末と指定したサーバーにのみ保存されます。アプリ内でAIモデルを呼び出すことはありません。AIは外部エージェントとしてサーバーのMCP経由でのみ参加します。")
            .font(.footnote)
            .foregroundStyle(.secondary)
        } header: {
          Text("このアプリについて")
        }
      }
      .navigationTitle("設定")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("キャンセル") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") { Task { await save() } }.disabled(working)
        }
      }
      .onAppear { urlText = model.baseURLString }
    }
  }

  private var tokenChange: String? {
    if removeToken { return "" }
    let trimmed = tokenText.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  private func test() async {
    working = true
    defer { working = false }
    validation = nil
    switch await model.testConnection(baseURL: urlText, token: removeToken ? nil : tokenChange) {
    case .failure(let error):
      validation = error.message
      testResult = nil
    case .success(let health):
      if !health.reachable { testResult = "サーバーに接続できません。URLとサーバーの起動状態を確認してください。" }
      else if !health.authenticated { testResult = "接続できましたが、認証に失敗しました。トークンを確認してください。" }
      else { testResult = "接続できました（\(health.schemaVersion ?? "ai.v1")）。" }
    }
  }

  private func save() async {
    working = true
    defer { working = false }
    if let error = await model.saveSettings(baseURL: urlText, token: tokenChange) {
      validation = error.message
      return
    }
    dismiss()
  }
}
