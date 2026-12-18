import { useEffect, useState } from 'react';
import { CanvasControlIcon } from '../canvas/CanvasControlIcon';
import { GrowingTextarea } from '../GrowingTextarea';
import { MarkdownPreview } from '../markdown/MarkdownPreview';
import { commentTimeLabel } from '../../domain/commentTime';
import { deriveNodeDisplayMarker, effectiveTone } from '../../domain/nodeContent';
import { DRAFT_LIMITS, LIMIT_MESSAGES, withinTextLimit, utf8Bytes } from '../../domain/draftValidation';
import type { StructureInsight } from '../../domain/structureInsights';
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
          rows={6}
          value={markdownContent.body}
          placeholder={'考えの根拠、確かめたいこと、次の一手など'}
          onChange={(event) => {
            const value = event.target.value;
            if (utf8Bytes(value) > DRAFT_LIMITS.markdownBytes) { setError(LIMIT_MESSAGES.markdown); return; }
            setError(null);
            onUpdateMarkdown(nodeId, value);
          }}
        />
        {error && <p role="alert">{error}</p>}
      </div>
      {markdownContent.body.trim() ? (
        <div className="markdown-preview-pane" aria-label="Markdown preview">
          <MarkdownPreview body={markdownContent.body} />
        </div>
      ) : null}
    </section>
  );
}

interface ChildNodeEditorProps {
  node: IdeaNode;
  checkLength: (value: string, max: number) => boolean;
  onEditLabel: (nodeId: string, label: string) => boolean;
  onEditDescription: (nodeId: string, description: string) => boolean;
}

function TypeMark({ node }: { node: IdeaNode }) {
  const marker = deriveNodeDisplayMarker(node);
  return marker.label ? <span className="type-mark" data-tone={effectiveTone(node)}><span aria-hidden="true">{marker.icon}</span>{marker.label}</span> : null;
}

interface ChildNodeEditorProps {
  node: IdeaNode;
  checkLength: (value: string, max: number) => boolean;
  onEditLabel: (nodeId: string, label: string) => boolean;
  onEditDescription: (nodeId: string, description: string) => boolean;
  onOpen?: (nodeId: string) => void;
}

// A child node's title and description, editable in place from its parent's panel. The title is only
// committed while non-empty (as with the selected node's title); the description may be cleared.
function ChildNodeEditor({ node, checkLength, onEditLabel, onEditDescription, onOpen }: ChildNodeEditorProps) {
  const [label, setLabel] = useState(node.label);
  const [description, setDescription] = useState(node.description ?? '');
  // A branch without a summary shows no empty field (a list of new branches read as double-spaced);
  // the summary field opens from the row's own button and closes again if left empty.
  const [addingDescription, setAddingDescription] = useState(false);
  const showDescription = description.trim() !== '' || addingDescription;

  useEffect(() => {
    setLabel(node.label);
    setDescription(node.description ?? '');
  }, [node.id, node.label, node.description]);

  return (
    <li className="child-node-editor">
      <div className="child-node-fields">
        <TypeMark node={node} />
        <GrowingTextarea
          className="child-node-title"
          aria-label={`${node.label} のタイトル`}
          rows={1}
          singleLine
          value={label}
          onValueChange={(value) => {
            if (!checkLength(value, DRAFT_LIMITS.label)) return;
            setLabel(value);
            if (value.trim()) onEditLabel(node.id, value);
          }}
        />
        {showDescription ? (
          <GrowingTextarea
            className="child-node-description"
            aria-label={`${node.label} の概要`}
            rows={1}
            value={description}
            placeholder="概要を入力"
            autoFocus={addingDescription && description === ''}
            onBlur={() => setAddingDescription(false)}
            onValueChange={(value) => {
              if (!checkLength(value, DRAFT_LIMITS.description)) return;
              setDescription(value);
              onEditDescription(node.id, value);
            }}
          />
        ) : null}
      </div>
      {showDescription ? null : (
        <button type="button" className="child-node-add-description" aria-label={`${node.label} に概要を追加`}
          title="概要を追加" onClick={() => setAddingDescription(true)}>
          ＋ 概要
        </button>
      )}
      {onOpen ? (
        <button type="button" className="child-node-open" aria-label={`${node.label} へ移動`} title="この枝へ移動" onClick={() => onOpen(node.id)}>
          <CanvasControlIcon id="go" />
        </button>
      ) : null}
    </li>
  );
}

interface ThinkingPanelProps {
  selectedNode: IdeaNode;
  childNodes: IdeaNode[];
  // Nodes from the theme down to the selected node's parent.
  path?: IdeaNode[];
  insights?: StructureInsight[];
  nodeLabel?: (nodeId: string) => string;
  onSelectNode?: (nodeId: string) => void;
  onAddChildNode?: () => void;
  panelState: 'mini' | 'detail';
  markdownContent: NodeMarkdownContent;
  selectedNodeComments?: NodeComment[];
  mcpChangeActive?: boolean;
  onEditNode: (label: string) => boolean;
  onEditNodeDisplayLabel: (nodeId: string, displayLabel: string) => boolean;
  onEditChildNodeLabel: (nodeId: string, label: string) => boolean;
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
  path = [],
  insights = [],
  nodeLabel = () => '',
  onSelectNode,
  onAddChildNode,
  panelState,
  markdownContent,
  selectedNodeComments = [],
  mcpChangeActive = false,
  onEditNode,
  onEditNodeDisplayLabel,
  onEditChildNodeLabel,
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
  // Opens by itself for a node that uses these fields; afterwards it is the user's to fold.
  const usesExtras = Boolean(selectedNode.displayLabel || selectedNode.subitems?.length);
  const [extrasOpen, setExtrasOpen] = useState(usesExtras);
  const mcpComments = selectedNodeComments.filter((comment) => comment.scope === 'mcp');

  useEffect(() => {
    setEditNodeLabel(selectedNode.label);
    setEditDisplayLabel(selectedNode.displayLabel ?? '');
    setEditDescription(selectedNode.description ?? '');
  }, [selectedNode.description, selectedNode.displayLabel, selectedNode.id, selectedNode.label]);

  useEffect(() => {
    setExtrasOpen(usesExtras);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a newly selected node decides; emptying a field must not fold it away mid-edit.
  }, [selectedNode.id]);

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
          <h1 key={selectedNode.id}>{selectedNode.label}</h1>
          <div className="panel-title-actions">
            {onTogglePanelState ? (
              <button type="button" className="panel-collapse" aria-label="詳細パネルを開く" title="詳細パネルを開く" onClick={onTogglePanelState}>
                <CanvasControlIcon id="expand" />
              </button>
            ) : null}
            {onCollapse ? (
              <button type="button" className="panel-collapse" aria-label="サイドパネルを閉じる" title="サイドパネルを閉じる" onClick={onCollapse}>
                <CanvasControlIcon id="panel-close" />
              </button>
            ) : null}
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="thinking-panel" aria-label="Thinking Panel">
      <h1 className="visually-hidden" key={selectedNode.id}>{selectedNode.label}</h1>
      <div className="panel-titlebar">
        {path.length > 0 ? (
          <nav className="panel-path" aria-label="テーマからの道筋">
            <ol>
              {path.map((node) => (
                <li key={node.id}>
                  <button type="button" title={node.label} onClick={() => onSelectNode?.(node.id)}>{node.label}</button>
                </li>
              ))}
            </ol>
          </nav>
        ) : <p className="panel-note">中心テーマ</p>}
        <div className="panel-title-actions">
          {onTogglePanelState ? (
            <button type="button" className="panel-collapse" aria-label="ミニパネルにする" title="ミニパネルにする" onClick={onTogglePanelState}>
              <CanvasControlIcon id="shrink" />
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
              <CanvasControlIcon id="panel-close" />
            </button>
          ) : null}
        </div>
      </div>

      <section className="node-detail" aria-label="選択ノードの基本情報">
        {inputError && <p role="alert">{inputError}</p>}
        <div className="node-detail-form panel-node-title">
          <div className="panel-node-title-head">
            <label htmlFor="edit-node-title">タイトル</label>
            <TypeMark node={selectedNode} />
          </div>
          <GrowingTextarea id="edit-node-title" rows={1} singleLine value={editNodeLabel} onValueChange={handleTitleChange} />
        </div>
        <div className="node-detail-form">
          <label htmlFor="edit-node-description">概要</label>
          <GrowingTextarea
            id="edit-node-description"
            rows={2}
            value={editDescription}
            placeholder="概要を入力"
            onValueChange={handleDescriptionChange}
          />
        </div>
        <details className="panel-more" open={extrasOpen} onToggle={(event) => setExtrasOpen(event.currentTarget.open)}>
          <summary>ラベルと詳細項目</summary>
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
          <label htmlFor="edit-node-subitems">詳細項目</label>
          <GrowingTextarea
            id="edit-node-subitems"
            rows={3}
            value={editSubitems}
            placeholder={`1行に1項目（${DRAFT_LIMITS.subitems}項目まで）`}
            onValueChange={handleSubitemsChange}
          />
        </div>
        </details>
      </section>

      <section className="panel-section panel-branches" aria-label="このノードの枝">
        <div className="panel-section-head">
          <h2>枝{childNodes.length > 0 ? <span className="panel-count">{childNodes.length}</span> : null}</h2>
          {onAddChildNode ? <button type="button" className="secondary-action" onClick={onAddChildNode}>＋ 枝を追加</button> : null}
        </div>
        {childNodes.length > 0 ? (
          <ul className="node-detail-list" aria-label="枝の一覧">
            {childNodes.map((node) => (
              <ChildNodeEditor
                key={node.id}
                node={node}
                checkLength={checkLength}
                onEditLabel={onEditChildNodeLabel}
                onEditDescription={onEditNodeDescription}
                onOpen={onSelectNode}
              />
            ))}
          </ul>
        ) : null}
      </section>

      {insights.length > 0 ? (
        <section className="panel-section structure-insights" aria-label="構造への問い">
          <h2>構造への問い</h2>
          <ul>
            {insights.map((insight) => (
              <li key={insight.id}>
                <p>{insight.message}</p>
                {insight.nodeIds.length > 0 ? (
                  <div className="structure-insight-nodes">
                    {insight.nodeIds.map((id) => (
                      <button key={id} type="button" onClick={() => onSelectNode?.(id)}>{nodeLabel(id)}</button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
                  <span>{comment.commenterLabel} · {commentTimeLabel(comment)}</span>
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
