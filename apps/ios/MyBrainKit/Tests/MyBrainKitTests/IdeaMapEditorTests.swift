import Foundation
import XCTest
@testable import MyBrainKit

final class IdeaMapEditorTests: XCTestCase {
  private var emitted: [LocalIdeaMapDraft] = []

  private func makeEditor(_ draft: LocalIdeaMapDraft? = nil) -> IdeaMapEditor {
    var start = draft ?? blankDraft(title: "テーマ")
    if draft == nil { start.hasStarted = true }
    let editor = IdeaMapEditor(draft: start, now: { Date(timeIntervalSince1970: 1_800_000_000) })
    editor.onDraftChange = { [weak self] in self?.emitted.append($0) }
    return editor
  }

  func testStartThemeCreatesBlankDocumentAndEmits() {
    let editor = IdeaMapEditor(draft: blankDraft())
    editor.onDraftChange = { [weak self] in self?.emitted.append($0) }
    XCTAssertFalse(editor.addChildNode(label: "  ") )
    XCTAssertTrue(editor.startTheme("  新規事業  "))
    XCTAssertEqual(editor.theme, "新規事業")
    XCTAssertEqual(editor.nodes.map(\.label), ["新規事業"])
    XCTAssertTrue(editor.hasStarted)
    XCTAssertEqual(emitted.last?.hasStarted, true)
    XCTAssertFalse(editor.canUndo, "starting a theme resets history")
  }

  func testDraftsAreNotEmittedBeforeTheThemeStarts() {
    let editor = IdeaMapEditor(draft: blankDraft())
    editor.onDraftChange = { [weak self] in self?.emitted.append($0) }
    editor.addChildNode(label: "子")
    XCTAssertTrue(emitted.isEmpty)
  }

  func testAddChildPlacesOneColumnOutwardSelectsItAndRequestsTitleEditing() {
    let editor = makeEditor()
    XCTAssertTrue(editor.addChildNode(label: "顧客"))
    let child = editor.nodes[1]
    XCTAssertEqual(child.id, "user-node-1")
    XCTAssertEqual(child.parentId, "root")
    XCTAssertEqual(child.createdBy, .user)
    XCTAssertEqual(child.type, .idea)
    XCTAssertEqual(child.position, childSlotPosition([editor.nodes[0]], parent: editor.nodes[0]))
    XCTAssertEqual(editor.selectedNodeId, child.id)
    XCTAssertEqual(editor.pendingEditNodeId, child.id)
    XCTAssertEqual(isValidDraft(editor.draft), true)
  }

  func testStandaloneNodeHasNoParentAndRejectsInvalidPositions() {
    let editor = makeEditor()
    XCTAssertTrue(editor.addNode(label: "独立", at: .percent(left: -20, top: 90)))
    let node = editor.nodes[1]
    XCTAssertNil(node.parentId)
    XCTAssertEqual(node.position, .percent(left: -20, top: 90))
    XCTAssertEqual(editor.selectedNodeId, node.id)
    XCTAssertTrue(editor.canDelete(node.id), "a standalone idea is not the primary root")
    XCTAssertFalse(editor.addNode(label: "不正", at: NodePosition(left: .string("calc(1px)"))))
    XCTAssertEqual(editor.nodes.count, 2)
  }

  func testSequenceContinuesFromExistingIds() {
    var draft = blankDraft()
    draft.hasStarted = true
    draft.nodes.append(IdeaNode(id: "user-node-41", label: "x", position: NodePosition(), parentId: "root", createdBy: .user))
    let editor = makeEditor(draft)
    editor.addChildNode(label: "y")
    XCTAssertEqual(editor.nodes.last?.id, "user-node-42")
  }

  func testEditingRootLabelRenamesTheme() {
    let editor = makeEditor()
    XCTAssertTrue(editor.editLabel("root", "改名"))
    XCTAssertEqual(editor.theme, "改名")
    XCTAssertFalse(editor.editLabel("root", String(repeating: "x", count: 121)))
    XCTAssertEqual(editor.editingError, "タイトルは120文字以内で入力してください。")
    XCTAssertEqual(editor.theme, "改名")
  }

  func testOptionalFieldsAreRemovedWhenCleared() {
    let editor = makeEditor()
    editor.editDescription("root", "概要")
    editor.editDisplayLabel("root", "ラベル")
    editor.editSubitems("root", ["a", " ", "b"])
    XCTAssertEqual(editor.nodes[0].subitems, ["a", "b"])
    editor.editDescription("root", "  ")
    editor.editDisplayLabel("root", "")
    editor.editSubitems("root", [])
    XCTAssertNil(editor.nodes[0].description)
    XCTAssertNil(editor.nodes[0].displayLabel)
    XCTAssertNil(editor.nodes[0].subitems)
    XCTAssertFalse(editor.editSubitems("root", (0..<11).map { "s\($0)" }))
    XCTAssertEqual(editor.editingError, "詳細項目は10項目以内で入力してください。")
  }

  func testMarkdownUpdateStampsTimeAndEnforcesByteLimit() {
    let editor = makeEditor()
    XCTAssertTrue(editor.updateMarkdown("root", "# 見出し"))
    XCTAssertEqual(editor.nodes[0].markdownContent?.body, "# 見出し")
    XCTAssertEqual(editor.nodes[0].markdownContent?.updatedAt, "2027-01-15T08:00:00.000Z")
    XCTAssertFalse(editor.updateMarkdown("root", String(repeating: "あ", count: 7000)))
    XCTAssertEqual(editor.editingError, "本文はUTF-8で20,000バイト以内にしてください。")
  }

  func testDeleteRemovesSubtreeConnectionsAndCommentsButNeverTheRoot() {
    let editor = makeEditor()
    editor.addChildNode(to: "root", label: "A")
    editor.addChildNode(to: "user-node-1", label: "A1")
    editor.addChildNode(to: "root", label: "B")
    editor.addConnection(from: "user-node-2", to: "user-node-3")
    editor.selectNode("user-node-2")
    editor.addNote("メモ")
    XCTAssertFalse(editor.deleteNode("root"))
    XCTAssertTrue(editor.deleteNode("user-node-1"))
    XCTAssertEqual(editor.nodes.map(\.id), ["root", "user-node-3"])
    XCTAssertTrue(editor.connections.isEmpty)
    XCTAssertTrue(editor.nodeComments.isEmpty)
    XCTAssertEqual(editor.selectedNodeId, "root", "selection falls back to the deleted node's parent")
  }

  func testUndoRedoRestoresDocumentAndSelection() {
    let editor = makeEditor()
    editor.addChildNode(label: "A")
    editor.editLabel("user-node-1", "A'")
    XCTAssertTrue(editor.undo())
    XCTAssertEqual(editor.nodes[1].label, "A")
    XCTAssertTrue(editor.undo())
    XCTAssertEqual(editor.nodes.count, 1)
    XCTAssertEqual(editor.selectedNodeId, "root")
    XCTAssertFalse(editor.undo())
    XCTAssertTrue(editor.redo())
    XCTAssertTrue(editor.redo())
    XCTAssertEqual(editor.nodes[1].label, "A'")
    XCTAssertFalse(editor.canRedo)
    editor.undo()
    editor.editDescription("root", "新しい編集")
    XCTAssertFalse(editor.canRedo, "a new edit clears the redo stack")
  }

  func testSelectionAloneIsNotUndoableButIsPersisted() {
    let editor = makeEditor()
    editor.addChildNode(label: "A")
    let count = emitted.count
    editor.selectNode("root")
    XCTAssertEqual(emitted.count, count + 1)
    XCTAssertEqual(emitted.last?.selectedNodeId, "root")
    editor.undo()
    XCTAssertEqual(editor.nodes.count, 1, "undo skipped over the selection change")
  }

  func testHistoryIsCappedAtSixty() {
    let editor = makeEditor()
    for index in 0..<70 { editor.editDescription("root", "v\(index)") }
    var undos = 0
    while editor.undo() { undos += 1 }
    XCTAssertEqual(undos, IdeaMapEditor.maxHistoryDepth)
  }

  func testDragProducesOneHistoryEntryAndOneSave() {
    let editor = makeEditor()
    editor.addChildNode(label: "A")
    let saves = emitted.count
    editor.beginMove("user-node-1")
    for step in 1...10 { editor.updateMove("user-node-1", to: .percent(left: Double(step), top: 1)) }
    XCTAssertEqual(emitted.count, saves, "intermediate frames are not saved")
    editor.commitMove("user-node-1", to: .percent(left: 10, top: 1))
    XCTAssertEqual(emitted.count, saves + 1)
    XCTAssertEqual(editor.nodes[1].position, .percent(left: 10, top: 1))
    editor.undo()
    XCTAssertEqual(editor.nodes.count, 2)
    XCTAssertNotEqual(editor.nodes[1].position, .percent(left: 10, top: 1))
    editor.undo()
    XCTAssertEqual(editor.nodes.count, 1)
  }

  func testTapWithoutMoveLeavesNoHistory() {
    let editor = makeEditor()
    let original = editor.nodes[0].position
    editor.beginMove("root")
    editor.updateMove("root", to: .percent(left: 1, top: 1))
    editor.commitMove("root", to: original)
    XCTAssertFalse(editor.canUndo)
    XCTAssertEqual(editor.nodes[0].position, original)
  }

  func testConnectionRules() {
    let editor = makeEditor()
    editor.addChildNode(to: "root", label: "A")
    editor.addChildNode(to: "root", label: "B")
    XCTAssertFalse(editor.addConnection(from: "root", to: "user-node-1"), "implied by the tree")
    XCTAssertFalse(editor.addConnection(from: "user-node-1", to: "user-node-1"))
    XCTAssertTrue(editor.addConnection(from: "user-node-1", to: "user-node-2"))
    XCTAssertFalse(editor.addConnection(from: "user-node-1", to: "user-node-2"), "duplicate")
    XCTAssertTrue(editor.connections[0].id.hasPrefix("connection-"))
    XCTAssertTrue(editor.removeConnection(editor.connections[0].id))
  }

  func testNotesAreScopedToTheSelectedNodeAndMcpQuestionsAreReadOnly() {
    var draft = blankDraft()
    draft.hasStarted = true
    draft.nodeComments = [NodeComment(id: "mcp-1", nodeId: "root", body: "問い", commenterLabel: "MCP", createdAtLabel: "x", scope: "mcp", createdBy: .ai)]
    let editor = makeEditor(draft)
    XCTAssertTrue(editor.addNote("  メモ  "))
    let note = editor.selectedNodeNotes[0]
    XCTAssertEqual(note.body, "メモ")
    XCTAssertEqual(note.id, "local-comment-1")
    XCTAssertEqual(note.commenterLabel, "自分")
    XCTAssertEqual(note.createdAtLabel, "2027-01-15 08:00")
    XCTAssertEqual(editor.selectedNodeMcpQuestions.map(\.id), ["mcp-1"])
    XCTAssertFalse(editor.editNote("mcp-1", "改変"))
    XCTAssertFalse(editor.deleteNote("mcp-1"))
    XCTAssertTrue(editor.editNote(note.id, "更新"))
    XCTAssertTrue(editor.deleteNote(note.id))
    XCTAssertEqual(editor.nodeComments.map(\.id), ["mcp-1"])
  }

  func testNodeLimitIsEnforced() {
    var draft = blankDraft()
    draft.hasStarted = true
    for index in 1..<DraftLimits.maxNodes {
      draft.nodes.append(IdeaNode(id: "n\(index)", label: "n", position: NodePosition(), parentId: "root", createdBy: .user))
    }
    let editor = makeEditor(draft)
    XCTAssertFalse(editor.addChildNode(label: "201"))
    XCTAssertEqual(editor.editingError, "ノードは最大200個です。不要なノードを削除してから追加してください。")
  }

  func testKeyboardStyleNavigation() {
    let editor = makeEditor()
    editor.addChildNode(to: "root", label: "A")
    editor.addChildNode(to: "root", label: "B")
    editor.addChildNode(to: "user-node-1", label: "A1")
    editor.selectNode("user-node-1")
    editor.selectInDirection(.right)
    XCTAssertEqual(editor.selectedNodeId, "user-node-2")
    editor.selectInDirection(.right)
    XCTAssertEqual(editor.selectedNodeId, "user-node-2", "no-op at the edge")
    editor.selectInDirection(.up)
    XCTAssertEqual(editor.selectedNodeId, "root")
    editor.selectInDirection(.down)
    XCTAssertEqual(editor.selectedNodeId, "user-node-1")
    editor.selectPreviousNode()
    XCTAssertEqual(editor.selectedNodeId, "root")
  }

  func testAutoLayoutIsOneUndoEntryAndSearchMatchesBodies() {
    let editor = makeEditor()
    editor.addChildNode(to: "root", label: "A")
    editor.updateMarkdown("user-node-1", "隠れたキーワード")
    let before = editor.nodes
    XCTAssertTrue(editor.autoLayout())
    XCTAssertNotEqual(editor.nodes, before)
    editor.undo()
    XCTAssertEqual(editor.nodes, before)
    XCTAssertEqual(editor.search("キーワード").map(\.id), ["user-node-1"])
    XCTAssertEqual(editor.search("").count, 2)
  }
}
