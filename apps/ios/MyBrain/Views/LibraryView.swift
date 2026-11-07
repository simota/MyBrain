import MyBrainKit
import SwiftUI
import UniformTypeIdentifiers

/// The canvas library ("思考キャンバス一覧"): create, open, rename, delete and import canvases.
@MainActor
struct LibraryView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.palette) private var palette
  @State private var renameTarget: CanvasIndexEntry?
  @State private var renameText = ""
  @State private var deleteTarget: CanvasIndexEntry?
  @State private var showSettings = false
  @State private var showImporter = false
  @State private var notice: String?
  @State private var recoveryTarget: RecoveryItem?

  var body: some View {
    let library = model.library
    content(library)
      .navigationTitle("思考キャンバス")
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button { showSettings = true } label: { Label("設定", systemImage: "gearshape") }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
          Button { showImporter = true } label: { Label("JSONを取り込む", systemImage: "square.and.arrow.down") }
          Button { library.createCanvas() } label: { Label("思考実験を始める", systemImage: "plus") }
            .accessibilityIdentifier("createCanvas")
        }
      }
      .refreshable { await library.retryPending() }
      .safeAreaInset(edge: .top) { banner(library) }
      .fileImporter(isPresented: $showImporter, allowedContentTypes: [.json]) { result in
        importFile(result)
      }
      .alert("名前を変更", isPresented: Binding(get: { renameTarget != nil }, set: { if !$0 { renameTarget = nil } })) {
        TextField("新しいタイトル", text: $renameText)
        Button("キャンセル", role: .cancel) { renameTarget = nil }
        Button("保存") {
          if let target = renameTarget { Task { await library.renameCanvas(target.id, to: renameText) } }
          renameTarget = nil
        }
        .disabled(renameText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      .confirmationDialog(
        "「\(deleteTarget?.title ?? "")」を削除しますか？", isPresented: Binding(get: { deleteTarget != nil }, set: { if !$0 { deleteTarget = nil } }),
        titleVisibility: .visible
      ) {
        Button("削除", role: .destructive) {
          if let target = deleteTarget { Task { await library.deleteCanvas(target.id) } }
          deleteTarget = nil
        }
      } message: {
        Text("この端末とサーバーの両方から削除されます。")
      }
      .alert(notice ?? "", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
        Button("OK", role: .cancel) {}
      }
      .sheet(isPresented: $showSettings) { SettingsView() }
      .sheet(item: $recoveryTarget) { item in RecoveryView(item: item) }
      .background(palette.map { Color($0.background) } ?? Color(.systemGroupedBackground))
  }

  @ViewBuilder private func content(_ library: CanvasLibrary) -> some View {
    if library.canvases.isEmpty {
      ContentUnavailableView {
        Label("まだ思考キャンバスはありません", systemImage: "point.3.connected.trianglepath.dotted")
      } description: {
        Text("最初の思考実験を始めましょう。曖昧なテーマを、試せる思考実験へ育てます。")
      } actions: {
        Button("＋ 思考実験を始める") { library.createCanvas() }
          .buttonStyle(.borderedProminent)
      }
    } else {
      List {
        ForEach(library.canvases) { entry in
          if entry.recovery {
            Button { recoveryTarget = RecoveryItem(entry: entry, raw: library.recoveryRaw[entry.id] ?? "") } label: {
              CanvasRow(entry: entry, status: .invalid, recovery: true)
            }
          } else {
            Button { Task { await library.openCanvas(entry.id) } } label: {
              CanvasRow(entry: entry, status: library.status(for: entry.id), recovery: false)
            }
            .accessibilityHint("キャンバスを開きます")
            .swipeActions(edge: .trailing) {
              Button(role: .destructive) { deleteTarget = entry } label: { Label("削除", systemImage: "trash") }
              Button { renameText = entry.title; renameTarget = entry } label: { Label("名前を変更", systemImage: "pencil") }
                .tint(.indigo)
            }
            .contextMenu {
              Button { renameText = entry.title; renameTarget = entry } label: { Label("名前を変更", systemImage: "pencil") }
              Button(role: .destructive) { deleteTarget = entry } label: { Label("削除", systemImage: "trash") }
            }
          }
        }
      }
      .listStyle(.insetGrouped)
      .scrollContentBackground(.hidden)
    }
  }

  @ViewBuilder private func banner(_ library: CanvasLibrary) -> some View {
    let message: String? = {
      if !library.isConfigured { return "サーバー未設定です。キャンバスはこの端末にのみ保存されます。" }
      switch library.libraryStatus {
      case .unauthorized: return "サーバーの認証に失敗しました。設定でトークンを確認してください。"
      case .failed: return "サーバーに接続できません。編集は端末に保存され、接続が戻ると同期します。"
      default: return library.storageError
      }
    }()
    if let message {
      Button { showSettings = true } label: {
        Label(message, systemImage: "exclamationmark.icloud")
          .font(.footnote)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(12)
          .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
      }
      .buttonStyle(.plain)
      .padding(.horizontal)
      .accessibilityHint("接続設定を開きます")
    }
  }

  private func importFile(_ result: Result<URL, Error>) {
    guard case .success(let url) = result else { return }
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    guard let data = try? Data(contentsOf: url), data.count <= DraftLimits.maxDraftJSONBytes * 2 else {
      notice = "ファイルを読み込めませんでした。"
      return
    }
    switch model.library.importCanvas(from: data) {
    case .success(let title): notice = "「\(title)」を取り込みました。"
    case .failure(let error): notice = error.message
    }
  }
}

@MainActor
private struct CanvasRow: View {
  let entry: CanvasIndexEntry
  let status: SyncStatus
  let recovery: Bool

  var body: some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        Text(entry.title)
          .font(.headline)
          .foregroundStyle(.primary)
          .lineLimit(2)
        Text(recovery ? "読み取れない保存データ（タップしてJSONを保存）" : "\(entry.nodeCount)ノード・\(entry.updatedAt.formatted(date: .numeric, time: .shortened))")
          .font(.subheadline)
          .foregroundStyle(.secondary)
      }
      Spacer()
      Image(systemName: status.symbol)
        .foregroundStyle(status == .conflict || status == .unauthorized || recovery ? .orange : .secondary)
        .accessibilityLabel(status.label)
    }
    .padding(.vertical, 4)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
}

struct RecoveryItem: Identifiable {
  let entry: CanvasIndexEntry
  let raw: String
  var id: String { entry.id }
}

/// Unreadable on-device data is never silently discarded: the user can save it as JSON first.
@MainActor
private struct RecoveryView: View {
  let item: RecoveryItem
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text("この端末に保存されたデータの形式を読み取れません。JSONとして保存し、修正してから「JSONを取り込む」で復元できます。")
        }
        Section("保存データ") {
          ShareLink(item: item.raw.isEmpty ? "{}" : item.raw, preview: SharePreview("\(item.entry.title).json")) {
            Label("元のJSONを共有・保存", systemImage: "square.and.arrow.up")
          }
          Text(item.raw.isEmpty ? "（本文なし）" : String(item.raw.prefix(2000)))
            .font(.caption.monospaced())
            .textSelection(.enabled)
        }
        Section {
          Button("このデータを破棄", role: .destructive) {
            model.library.discardRecovery(item.id)
            dismiss()
          }
        }
      }
      .navigationTitle("保存データの保護")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
    }
  }
}
