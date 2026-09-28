import { useEffect, useState } from 'react';
import { MarkdownPreview } from '../markdown/MarkdownPreview';
import { deriveNodeDisplayMarker } from '../../domain/nodeContent';
import { DRAFT_LIMITS, withinTextLimit, utf8Bytes } from '../../domain/draftValidation';
import type { IdeaNode, NodeComment, NodeMarkdownContent } from '../../domain/types';

interface MarkdownNodeEditorProps {
  nodeId: string;
  markdownContent: NodeMarkdownContent;
  onUpdateMarkdown: (nodeId: string, body: string) => boolean;
}

function MarkdownNodeEditor({ nodeId, markdownContent, onUpdateMarkdown }: MarkdownNodeEditorProps) {
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="panel-section markdown-editor" aria-label="Markdown 本文">
      <h2>本文</h2>
      <div className="markdown-editor-grid">
        <label htmlFor="markdown-body">Markdown</label>
        <textarea
          id="markdown-body"
          rows={10}
          value={markdownContent.body}
          placeholder={'## 実験案\n- 顧客:\n- 課題:\n\n| 項目 | 内容 |\n| --- | --- |'}
          onChange={(event) => {
            const value = event.target.value;
            if (utf8Bytes(value) > DRAFT_LIMITS.markdownBytes) { setError('本文はUTF-8で20,000バイト以内にしてください。'); return; }
            setError(null);
            onUpdateMarkdown(nodeId, value);
          }}
        />
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="markdown-preview-pane" aria-label="Markdown preview">
        {markdownContent.body.trim() ? <MarkdownPreview body={markdownContent.body} /> : <p className="panel-note">本文はまだありません。</p>}
      </div>
    </section>
  );
}

interface ThinkingPanelProps {
  selectedNode: IdeaNode;
  childNodes: IdeaNode[];
  panelState: 'mini' | 'detail';
  markdownContent: NodeMarkdownContent;
  selectedNodeComments?: NodeComment[];
  mcpChangeActive?: boolean;
  onEditNode: (label: string) => boolean;
  onEditNodeDisplayLabel: (nodeId: string, displayLabel: string) => boolean;
  onEditNodeDescription: (nodeId: string, description: string) => boolean;
  onEditNodeSubitems: (nodeId: string, subitems: string[]) => boolean;
  onUpdateMarkdown: (nodeId: string, body: string) => boolean;
  // Collapse the panel into the canvas (a reopen affordance lives in the workspace). Optional so the
  // panel still renders standalone without a toggle.
  onCollapse?: () => void;
  onTogglePanelState?: () => void;
}

export function ThinkingPanel({
  selectedNode,
  childNodes,
  panelState,
  markdownContent,
  selectedNodeComments = [],
  mcpChangeActive = false,
  onEditNode,
  onEditNodeDisplayLabel,
  onEditNodeDescription,
  onEditNodeSubitems,
  onUpdateMarkdown,
  onCollapse,
  onTogglePanelState,
}: ThinkingPanelProps) {
  const [editNodeLabel, setEditNodeLabel] = useState(selectedNode.label);
  const [editDisplayLabel, setEditDisplayLabel] = useState(selectedNode.displayLabel ?? '');
  const [editDescription, setEditDescription] = useState(selectedNode.description ?? '');
  // One subitem per line. Keyed on the joined text (not the array) so a trailing newline being
  // typed is not wiped by the resync below while the committed list is unchanged.
  const committedSubitems = (selectedNode.subitems ?? []).join('\n');
  const [editSubitems, setEditSubitems] = useState(committedSubitems);
  const [inputError, setInputError] = useState<string | null>(null);
  const mcpComments = selectedNodeComments.filter((comment) => comment.scope === 'mcp');

  useEffect(() => {
    setEditNodeLabel(selectedNode.label);
    setEditDisplayLabel(selectedNode.displayLabel ?? '');
    setEditDescription(selectedNode.description ?? '');
  }, [selectedNode.description, selectedNode.displayLabel, selectedNode.id, selectedNode.label]);

  useEffect(() => {
    setEditSubitems(committedSubitems);
  }, [committedSubitems, selectedNode.id]);

  function handleTitleChange(value: string) {
    if (!checkLength(value, DRAFT_LIMITS.label)) return;
    setEditNodeLabel(value);
    if (value.trim()) onEditNode(value);
  }

  function handleDisplayLabelChange(value: string) {
    if (!checkLength(value, DRAFT_LIMITS.label)) return;
    setEditDisplayLabel(value);
    onEditNodeDisplayLabel(selectedNode.id, value);
  }

  function handleDescriptionChange(value: string) {
    if (!checkLength(value, DRAFT_LIMITS.description)) return;
    setEditDescription(value);
    onEditNodeDescription(selectedNode.id, value);
  }

  function handleSubitemsChange(value: string) {
    const lines = value.split('\n');
    if (lines.filter((line) => line.trim()).length > DRAFT_LIMITS.subitems) {
      setInputError(`詳細項目は${DRAFT_LIMITS.subitems}項目以内で入力してください。`);
      return;
    }
    if (!lines.every((line) => checkLength(line, DRAFT_LIMITS.label))) return;
    setEditSubitems(value);
    onEditNodeSubitems(selectedNode.id, lines);
  }

  function checkLength(value: string, max: number) {
    const valid = withinTextLimit(value, max);
    setInputError(valid ? null : `${max}文字以内で入力してください。`);
    return valid;
  }

  if (panelState === 'mini') {
    return (
      <aside className="thinking-panel mini" aria-label="Thinking Panel">
        <div className="panel-titlebar">
          <h1>{selectedNode.label}</h1>
          <div className="panel-title-actions">
            {onTogglePanelState ? (
              <button type="button" className="panel-collapse" aria-label="詳細パネルを開く" title="詳細パネルを開く" onClick={onTogglePanelState}>
                ⤢
              </button>
            ) : null}
            {onCollapse ? (
              <button type="button" className="panel-collapse" aria-label="サイドパネルを閉じる" title="サイドパネルを閉じる" onClick={onCollapse}>
                ›
              </button>
            ) : null}
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="thinking-panel" aria-label="Thinking Panel">
      <div className="panel-titlebar">
        <h1>{selectedNode.label}</h1>
        <div className="panel-title-actions">
          {onTogglePanelState ? (
            <button type="button" className="panel-collapse" aria-label="ミニパネルにする" title="ミニパネルにする" onClick={onTogglePanelState}>
              ⤡
            </button>
          ) : null}
          {onCollapse ? (
            <button
              type="button"
              className="panel-collapse"
              aria-label="サイドパネルを閉じる"
              aria-expanded={true}
              title="サイドパネルを閉じる"
              onClick={onCollapse}
            >
              ›
            </button>
          ) : null}
        </div>
      </div>
      <section className="panel-section node-detail" aria-label="選択ノードの基本情報">
        <h2>基本情報</h2>
        {inputError && <p role="alert">{inputError}</p>}
        <div className="node-detail-form">
          <label htmlFor="edit-node-title">タイトル</label>
          <input id="edit-node-title" value={editNodeLabel} onChange={(event) => handleTitleChange(event.target.value)} />
        </div>
        <div className="node-detail-form">
          <label htmlFor="edit-node-display-label">ラベル</label>
          <input
            id="edit-node-display-label"
            value={editDisplayLabel}
            placeholder="任意で入力"
            onChange={(event) => handleDisplayLabelChange(event.target.value)}
          />
        </div>
        <div className="node-detail-form">
          <label htmlFor="edit-node-description">概要</label>
          <textarea
            id="edit-node-description"
            rows={3}
            value={editDescription}
            placeholder="概要を入力"
            onChange={(event) => handleDescriptionChange(event.target.value)}
          />
        </div>
        <div className="node-detail-form">
          <label htmlFor="edit-node-subitems">詳細項目</label>
          <textarea
            id="edit-node-subitems"
            rows={Math.min(Math.max(editSubitems.split('\n').length, 3), DRAFT_LIMITS.subitems)}
            value={editSubitems}
            placeholder={`1行に1項目（${DRAFT_LIMITS.subitems}項目まで）`}
            onChange={(event) => handleSubitemsChange(event.target.value)}
          />
        </div>
        {childNodes.length > 0 ? (
          <ul className="node-detail-list" aria-label="ノード">
            {childNodes.map((node) => (
              <li key={node.id}>
                <strong>{node.label}</strong>
                {node.description || deriveNodeDisplayMarker(node).label ? <span>{node.description ?? deriveNodeDisplayMarker(node).label}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {mcpChangeActive || mcpComments.length > 0 ? (
        <section className="panel-section mcp-insight" aria-label="MCPから届いた問い" aria-live={mcpChangeActive ? 'polite' : undefined}>
          <h2>MCPから届いた問い</h2>
          {mcpComments.length === 0 ? (
            <p className="panel-note">MCPからの更新を反映しました。</p>
          ) : (
            <ul className="mcp-insight-list">
              {mcpComments.map((comment) => (
                <li key={comment.id}>
                  <p>{comment.body}</p>
                  <span>{comment.commenterLabel} · {comment.createdAtLabel}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <MarkdownNodeEditor
        nodeId={selectedNode.id}
        markdownContent={markdownContent}
        onUpdateMarkdown={onUpdateMarkdown}
      />

    </aside>
  );
}
