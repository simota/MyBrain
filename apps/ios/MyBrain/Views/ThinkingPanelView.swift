import MyBrainKit
import SwiftUI

/// The Thinking Panel (apps/web/src/components/panel/ThinkingPanel.tsx): a thinking surface for the
/// selected node, not a generic inspector — basic info, child nodes, questions an external agent
/// left over MCP (read-only, confirmed data), the user's memos, and the Markdown body with preview.
@MainActor
struct ThinkingPanelView: View {
  @Bindable var editor: IdeaMapEditor
  let canvasId: String
  let onSelectNode: (String) -> Void

  @Environment(AppModel.self) private var model
  @State private var title = ""
  @State private var displayLabel = ""
  @State private var summary = ""
  @State private var subitems = ""
  @State private var body_ = ""
  @State private var newNote = ""
  @State private var editingNote: NodeComment?
  @State private var editingNoteText = ""
  @State private var previewMode = false
  @State private var bodyCommit: Task<Void, Never>?
  @State private var loadedNodeId: String?
  @FocusState private var focus: Field?

  private enum Field: Hashable { case title, label, summary, subitems, body, note }

  var body: some View {
    let node = editor.selectedNode
    NavigationStack {
      Form {
        if let change = model.library.lastMcpChange, change.mapId != nil,
           change.mapId == model.library.activeEntry?.remoteMapId {
          Section {
            Label("MCPからの更新を反映しました。", systemImage: "sparkles")
              .font(.footnote)
          }
        }
        basicInfo(node)
        children(node)
        mcpQuestions
        notes
        markdownBody
        connections(node)
        if editor.canDelete(node.id) {
          Section {
            Button("このノードを削除（子ノードを含む）", role: .destructive) { editor.deleteNode(node.id) }
          } footer: {
            Text("削除は「元に戻す」で取り消せます。")
          }
        }
      }
      .alert("メモを編集", isPresented: Binding(get: { editingNote != nil }, set: { if !$0 { editingNote = nil } })) {
        TextField("メモ", text: $editingNoteText)
        Button("キャンセル", role: .cancel) { editingNote = nil }
        Button("保存") {
          if let note = editingNote { editor.editNote(note.id, editingNoteText) }
          editingNote = nil
        }
      }
      .navigationTitle(node.label)
      .navigationBarTitleDisplayMode(.inline)
      .onAppear { load(node) }
      .onChange(of: editor.selectedNodeId) { _, _ in
        commitAll()
        load(editor.selectedNode)
      }
      .onChange(of: editor.nodes) { _, _ in
        // External changes (undo, MCP reload) refresh fields that are not being edited.
        if focus == nil { load(editor.selectedNode) }
      }
      .onChange(of: focus) { previous, _ in commit(previous) }
      .onDisappear { commitAll() }
    }
  }

  // MARK: Sections

  private func basicInfo(_ node: IdeaNode) -> some View {
    Section("基本情報") {
      LabeledContent("タイトル") {
        TextField("タイトル", text: $title)
          .focused($focus, equals: .title)
          .submitLabel(.done)
          .onSubmit { commit(.title) }
          .multilineTextAlignment(.trailing)
      }
      LabeledContent("ラベル") {
        TextField(deriveNodeDisplayMarker(node).label.isEmpty ? "任意で入力" : deriveNodeDisplayMarker(node).label, text: $displayLabel)
          .focused($focus, equals: .label)
          .onSubmit { commit(.label) }
          .multilineTextAlignment(.trailing)
      }
      VStack(alignment: .leading) {
        Text("概要").font(.caption).foregroundStyle(.secondary)
        TextField("概要を入力", text: $summary, axis: .vertical)
          .lineLimit(1...5)
          .focused($focus, equals: .summary)
      }
      VStack(alignment: .leading) {
        Text("詳細項目").font(.caption).foregroundStyle(.secondary)
        TextField("1行に1項目（\(DraftLimits.subitems)項目まで）", text: $subitems, axis: .vertical)
          .lineLimit(2...10)
          .focused($focus, equals: .subitems)
      }
    }
  }

  private func children(_ node: IdeaNode) -> some View {
    let items = editor.children(of: node.id)
    return Section("子ノード") {
      if items.isEmpty {
        Text("子ノードはまだありません。").foregroundStyle(.secondary)
      }
      ForEach(items) { child in
        Button { onSelectNode(child.id) } label: {
          HStack {
            Text(deriveNodeDisplayMarker(child).icon)
            Text(child.label).foregroundStyle(.primary)
            Spacer()
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
          }
        }
        .accessibilityHint("このノードを選択します")
      }
      if let parentId = node.parentId, let parent = editor.node(parentId) {
        Button { onSelectNode(parent.id) } label: { Label("親ノード: \(parent.label)", systemImage: "arrow.up") }
      }
    }
  }

  @ViewBuilder private var mcpQuestions: some View {
    let questions = editor.selectedNodeMcpQuestions
    if !questions.isEmpty {
      Section {
        ForEach(questions) { question in
          VStack(alignment: .leading, spacing: 4) {
            Text(question.body)
            Text("\(question.commenterLabel)・\(question.createdAtLabel)").font(.caption).foregroundStyle(.secondary)
          }
          .accessibilityElement(children: .combine)
        }
      } header: {
        Text("MCPから届いた問い")
      } footer: {
        Text("外部エージェントがMCP経由で追加し、サーバーで検証済みの問いです。")
      }
    }
  }

  private var notes: some View {
    Section("メモ") {
      ForEach(editor.selectedNodeNotes) { note in
        VStack(alignment: .leading, spacing: 4) {
          Text(note.body)
          Text(note.createdAtLabel).font(.caption).foregroundStyle(.secondary)
        }
        .swipeActions {
          Button(role: .destructive) { editor.deleteNote(note.id) } label: { Label("メモを削除", systemImage: "trash") }
          Button { editingNoteText = note.body; editingNote = note } label: { Label("メモを編集", systemImage: "pencil") }
        }
        .contextMenu {
          Button { editingNoteText = note.body; editingNote = note } label: { Label("メモを編集", systemImage: "pencil") }
          Button(role: .destructive) { editor.deleteNote(note.id) } label: { Label("メモを削除", systemImage: "trash") }
        }
      }
      HStack {
        TextField("メモを追加", text: $newNote, axis: .vertical)
          .focused($focus, equals: .note)
        Button("追加") {
          if editor.addNote(newNote) { newNote = "" }
        }
        .disabled(newNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
  }

  private var markdownBody: some View {
    Section {
      Picker("表示", selection: $previewMode) {
        Text("編集").tag(false)
        Text("プレビュー").tag(true)
      }
      .pickerStyle(.segmented)
      if previewMode {
        if body_.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          Text("本文はまだありません。").foregroundStyle(.secondary)
        } else {
          MarkdownPreview(source: body_)
        }
      } else {
        TextEditor(text: $body_)
          .font(.body.monospaced())
          .frame(minHeight: 180)
          .focused($focus, equals: .body)
          .accessibilityLabel("Markdown 本文")
          .onChange(of: body_) { _, _ in scheduleBodyCommit() }
        Text("\(utf8Bytes(body_).formatted()) / \(DraftLimits.markdownBytes.formatted()) バイト")
          .font(.caption2)
          .foregroundStyle(utf8Bytes(body_) > DraftLimits.markdownBytes ? .red : .secondary)
      }
    } header: {
      Text("本文")
    }
  }

  @ViewBuilder private func connections(_ node: IdeaNode) -> some View {
    let related = editor.connections.filter { $0.sourceNodeId == node.id || $0.targetNodeId == node.id }
    if !related.isEmpty {
      Section("関連線") {
        ForEach(related) { connection in
          let otherId = connection.sourceNodeId == node.id ? connection.targetNodeId : connection.sourceNodeId
          HStack {
            Image(systemName: connection.sourceNodeId == node.id ? "arrow.right" : "arrow.left")
            Text(editor.node(otherId)?.label ?? otherId)
          }
          .swipeActions {
            Button(role: .destructive) { editor.removeConnection(connection.id) } label: { Label("接続を削除", systemImage: "trash") }
          }
        }
      }
    }
  }

  // MARK: Field sync

  private func load(_ node: IdeaNode) {
    loadedNodeId = node.id
    title = node.label
    displayLabel = node.displayLabel ?? ""
    summary = node.description ?? ""
    subitems = (node.subitems ?? []).joined(separator: "\n")
    body_ = node.markdownContent?.body ?? ""
  }

  private func scheduleBodyCommit() {
    bodyCommit?.cancel()
    bodyCommit = Task { @MainActor in
      try? await Task.sleep(nanoseconds: 600_000_000)
      guard !Task.isCancelled else { return }
      commit(.body)
    }
  }

  private func commitAll() {
    for field in [Field.title, .label, .summary, .subitems, .body] { commit(field) }
  }

  private func commit(_ field: Field?) {
    guard let field, let id = loadedNodeId, let node = editor.node(id) else { return }
    switch field {
    case .title:
      if title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { title = node.label }
      else if title != node.label && !editor.editLabel(id, title) { title = node.label }
    case .label:
      if displayLabel != (node.displayLabel ?? "") { editor.editDisplayLabel(id, displayLabel) }
    case .summary:
      if summary != (node.description ?? "") { editor.editDescription(id, summary) }
    case .subitems:
      let items = subitems.components(separatedBy: "\n")
      if items.map({ $0.trimmingCharacters(in: .whitespaces) }).filter({ !$0.isEmpty }) != (node.subitems ?? []) {
        editor.editSubitems(id, items)
      }
    case .body:
      bodyCommit?.cancel()
      if body_ != (node.markdownContent?.body ?? "") { editor.updateMarkdown(id, body_) }
    case .note:
      break
    }
  }
}

/// Renders the Markdown subset parsed by MarkdownBlocks. HTML is shown as text, images are not
/// fetched, and only http(s)/mailto links open.
@MainActor
struct MarkdownPreview: View {
  let source: String

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(MarkdownBlocks.parse(source).enumerated()), id: \.offset) { _, block in
        view(for: block)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .environment(\.openURL, OpenURLAction { url in
      MarkdownBlocks.isAllowedLink(url) ? .systemAction : .discarded
    })
    .accessibilityLabel("Markdown preview")
  }

  private func inline(_ text: String) -> Text {
    let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    if let attributed = try? AttributedString(markdown: text, options: options) { return Text(attributed) }
    return Text(text)
  }

  @ViewBuilder private func view(for block: MarkdownBlock) -> some View {
    switch block {
    case .heading(let level, let text):
      inline(text).font(level == 1 ? .title2.bold() : level == 2 ? .title3.bold() : .headline)
        .accessibilityAddTraits(.isHeader)
    case .paragraph(let text):
      inline(text)
    case .bullet(let text, let depth):
      HStack(alignment: .firstTextBaseline) { Text("•"); inline(text) }.padding(.leading, CGFloat(depth) * 16)
    case .ordered(let number, let text, let depth):
      HStack(alignment: .firstTextBaseline) { Text("\(number)."); inline(text) }.padding(.leading, CGFloat(depth) * 16)
    case .task(let checked, let text, let depth):
      HStack(alignment: .firstTextBaseline) {
        Image(systemName: checked ? "checkmark.square" : "square")
        inline(text)
      }
      .padding(.leading, CGFloat(depth) * 16)
      .accessibilityElement(children: .combine)
      .accessibilityValue(checked ? "完了" : "未完了")
    case .quote(let text):
      inline(text).foregroundStyle(.secondary).padding(.leading, 10)
        .overlay(alignment: .leading) { Rectangle().fill(.tertiary).frame(width: 3) }
    case .code(_, let text):
      ScrollView(.horizontal) {
        Text(text).font(.caption.monospaced()).textSelection(.enabled).padding(8)
      }
      .background(RoundedRectangle(cornerRadius: 8).fill(Color(.tertiarySystemFill)))
    case .table(let header, let rows):
      ScrollView(.horizontal) {
        Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 6) {
          GridRow { ForEach(Array(header.enumerated()), id: \.offset) { _, cell in inline(cell).bold() } }
          Divider()
          ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
            GridRow { ForEach(Array(row.enumerated()), id: \.offset) { _, cell in inline(cell) } }
          }
        }
        .font(.callout)
      }
    case .image(let alt):
      Label(alt.isEmpty ? "画像" : alt, systemImage: "photo").foregroundStyle(.secondary)
    case .rule:
      Divider()
    }
  }
}
