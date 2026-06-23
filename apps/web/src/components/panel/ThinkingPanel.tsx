import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  LOCAL_RICH_OBJECT_STORAGE_PREFIX,
  MAX_RICH_IMAGE_BYTES,
  richBlockLabel,
  serializeRichBlockForEditing,
} from '../../domain/richContent';
import type {
  GhostSuggestion,
  HypothesisSnapshot,
  IdeaNode,
  Mode,
  NodeComment,
  NodeRichContent,
  RichAsset,
  RichBlock,
  RichBlockType,
} from '../../domain/types';
import type { RichImageUploadResult } from '../../state/useIdeaMap';

interface ValidationLogSectionProps {
  inputId: string;
  validationLogText: string;
  validationLogs: Array<{ id: string; body: string; createdAt: string }>;
  onLogTextChange: (value: string) => void;
  onLogSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

function ValidationLogSection({
  inputId,
  validationLogText,
  validationLogs,
  onLogTextChange,
  onLogSubmit,
}: ValidationLogSectionProps) {
  return (
    <>
      <form className="node-op-form" onSubmit={onLogSubmit}>
        <label htmlFor={inputId}>学びメモ</label>
        <input
          id={inputId}
          value={validationLogText}
          onChange={(event) => onLogTextChange(event.target.value)}
        />
        <button type="submit" disabled={validationLogText.trim().length === 0}>
          学びを追加
        </button>
      </form>
      <p className="panel-note">ローカルの仮説メモです。参加者記録や引用ではありません。</p>
      {validationLogs.length > 0 ? (
        <ul className="local-suggestion-list">
          {validationLogs.map((log) => (
            <li key={log.id}>
              {log.body}
              {log.createdAt ? <span className="list-meta">{formatDateTimeLabel(log.createdAt)}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

interface EvaluationListProps {
  evaluationItems: Array<{ label: string; value: string; reason: string }>;
}

function EvaluationList({ evaluationItems }: EvaluationListProps) {
  return (
    <div className="evaluation-list">
      {evaluationItems.map((item) => (
        <div className="evaluation-item" key={item.label}>
          <strong>{item.label}</strong>
          <span>{item.value}</span>
          <p>{item.reason}</p>
        </div>
      ))}
    </div>
  );
}

type AddableRichBlockType = Exclude<RichBlockType, 'image'>;

const richBlockTypes: AddableRichBlockType[] = [
  'hypothesis',
  'evidence',
  'validation_action',
  'paragraph',
  'heading',
  'bullet_list',
  'checklist',
  'simple_table',
  'link_quote',
];

interface RichNodeEditorProps {
  nodeId: string;
  richContent: NodeRichContent;
  onAddRichBlock: (nodeId: string, type: AddableRichBlockType, value: string) => boolean;
  onUpdateRichBlock: (nodeId: string, blockId: string, value: string) => boolean;
  onDeleteRichBlock: (nodeId: string, blockId: string) => boolean;
  onUploadRichImageBlock: (nodeId: string, file: File) => Promise<RichImageUploadResult>;
}

function RichNodeEditor({
  nodeId,
  richContent,
  onAddRichBlock,
  onUpdateRichBlock,
  onDeleteRichBlock,
  onUploadRichImageBlock,
}: RichNodeEditorProps) {
  const [blockType, setBlockType] = useState<AddableRichBlockType>('paragraph');
  const [blockValue, setBlockValue] = useState('');
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploaded' | 'invalid-type' | 'too-large' | 'failed'>('idle');

  function handleAddBlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onAddRichBlock(nodeId, blockType, blockValue)) setBlockValue('');
  }

  async function handleImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const result = await onUploadRichImageBlock(nodeId, file);
    if (result.status === 'ok') {
      setUploadStatus('uploaded');
    } else if (result.status === 'invalid' && result.reason === 'type') {
      setUploadStatus('invalid-type');
    } else if (result.status === 'invalid' && result.reason === 'size') {
      setUploadStatus('too-large');
    } else {
      setUploadStatus('failed');
    }
  }

  return (
    <section className="panel-section rich-editor" aria-label="リッチノードエディター">
      <h2>ノード本文</h2>
      <form className="rich-block-add" onSubmit={handleAddBlock}>
        <label htmlFor="rich-block-type">ブロック</label>
        <select id="rich-block-type" value={blockType} onChange={(event) => setBlockType(event.target.value as AddableRichBlockType)}>
          {richBlockTypes.map((type) => (
            <option key={type} value={type}>
              {richBlockLabel(type)}
            </option>
          ))}
        </select>
        <label htmlFor="rich-block-value">内容</label>
        <textarea
          id="rich-block-value"
          rows={blockType === 'simple_table' ? 4 : 3}
          value={blockValue}
          placeholder={placeholderFor(blockType)}
          onChange={(event) => setBlockValue(event.target.value)}
        />
        <button type="submit" disabled={blockValue.trim().length === 0}>
          ブロックを追加
        </button>
      </form>

      <div className="rich-image-upload">
        <label htmlFor="rich-image-upload">画像アップロード</label>
        <input id="rich-image-upload" type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageUpload} />
        <p className="panel-note">
          PNG/JPEG/WebP、最大{Math.round(MAX_RICH_IMAGE_BYTES / 1024 / 1024)}MB。画像本体は map draft JSON ではなく object key 参照として扱います。
        </p>
        {uploadStatus !== 'idle' ? <p className="panel-note">{uploadStatusLabel(uploadStatus)}</p> : null}
      </div>

      {richContent.blocks.length === 0 ? (
        <p className="panel-note">本文ブロックはまだありません。仮説、根拠、検証アクションや自由メモを追加できます。</p>
      ) : (
        <div className="rich-block-list">
          {richContent.blocks.map((block) => (
            <RichBlockEditor
              key={block.id}
              nodeId={nodeId}
              block={block}
              asset={block.type === 'image' ? richContent.assets.find((item) => item.id === block.assetId) : undefined}
              onUpdateRichBlock={onUpdateRichBlock}
              onDeleteRichBlock={onDeleteRichBlock}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function RichBlockEditor({
  nodeId,
  block,
  asset,
  onUpdateRichBlock,
  onDeleteRichBlock,
}: {
  nodeId: string;
  block: RichBlock;
  asset?: RichAsset;
  onUpdateRichBlock: (nodeId: string, blockId: string, value: string) => boolean;
  onDeleteRichBlock: (nodeId: string, blockId: string) => boolean;
}) {
  const [value, setValue] = useState(serializeRichBlockForEditing(block));

  useEffect(() => {
    setValue(serializeRichBlockForEditing(block));
  }, [block]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onUpdateRichBlock(nodeId, block.id, value);
  }

  return (
    <article className="rich-block" data-rich-block-type={block.type}>
      <header>
        <strong>{richBlockLabel(block.type)}</strong>
        <button type="button" onClick={() => onDeleteRichBlock(nodeId, block.id)}>
          削除
        </button>
      </header>
      {block.type === 'image' ? (
        <div className="rich-image-block">
          {asset ? <img src={resolveRichAssetPreview(asset)} alt={block.altText || asset.displayName} /> : null}
          <span>{asset?.displayName ?? block.displayName}</span>
          <form className="node-op-form" onSubmit={handleSubmit}>
            <label htmlFor={`${block.id}-alt`}>代替テキスト</label>
            <input id={`${block.id}-alt`} value={value} onChange={(event) => setValue(event.target.value)} />
            <button type="submit">画像説明を更新</button>
          </form>
        </div>
      ) : (
        <form className="node-op-form" onSubmit={handleSubmit}>
          <label htmlFor={`${block.id}-editor`}>{richBlockLabel(block.type)}を編集</label>
          <textarea id={`${block.id}-editor`} rows={block.type === 'simple_table' ? 4 : 3} value={value} onChange={(event) => setValue(event.target.value)} />
          <button type="submit" disabled={value.trim().length === 0}>
            更新
          </button>
        </form>
      )}
    </article>
  );
}

function placeholderFor(type: AddableRichBlockType) {
  switch (type) {
    case 'simple_table':
      return '列A | 列B\n値A | 値B';
    case 'bullet_list':
    case 'checklist':
      return '1行に1項目';
    case 'link_quote':
      return 'https://example.com\n引用またはメモ';
    default:
      return '本文を入力';
  }
}

function uploadStatusLabel(status: 'uploaded' | 'invalid-type' | 'too-large' | 'failed') {
  switch (status) {
    case 'uploaded':
      return '画像を object storage 参照として追加しました。';
    case 'invalid-type':
      return 'PNG/JPEG/WebP 以外の画像は追加できません。';
    case 'too-large':
      return '画像サイズが上限を超えています。';
    case 'failed':
      return '画像の追加に失敗しました。';
  }
}

function resolveRichAssetPreview(asset: RichAsset) {
  if (asset.displayUrl.startsWith('ideamap-object://')) {
    try {
      return window.localStorage.getItem(`${LOCAL_RICH_OBJECT_STORAGE_PREFIX}${asset.objectKey}`) ?? asset.displayUrl;
    } catch (_error: unknown) {
      return asset.displayUrl;
    }
  }
  return asset.displayUrl;
}

interface ThinkingPanelProps {
  hypothesis: HypothesisSnapshot;
  selectedNode: IdeaNode;
  mode: Mode;
  childNodes: IdeaNode[];
  visibleGhosts: GhostSuggestion[];
  selectedNodeComments: NodeComment[];
  selectedNodeValidationLogs: Array<{ id: string; body: string; createdAt: string }>;
  hypothesisHistory: Array<{ id: string; nodeLocalId: string | null; hypothesis: HypothesisSnapshot; createdAt: string }>;
  exportHistory: Array<{ id: string; title: string; format: string; createdAt: string }>;
  remoteSaveStatus: 'idle' | 'saving' | 'synced' | 'conflict' | 'failed' | 'unconfigured';
  markdownDraft: string;
  panelState: 'mini' | 'detail';
  richContent: NodeRichContent;
  onAddNode: (label: string) => boolean;
  onEditNode: (label: string) => boolean;
  onEditNodeDescription: (nodeId: string, description: string) => boolean;
  onAddRichBlock: (nodeId: string, type: AddableRichBlockType, value: string) => boolean;
  onUpdateRichBlock: (nodeId: string, blockId: string, value: string) => boolean;
  onDeleteRichBlock: (nodeId: string, blockId: string) => boolean;
  onUploadRichImageBlock: (nodeId: string, file: File) => Promise<RichImageUploadResult>;
  onDeleteNode: () => boolean;
  onAddNodeComment: (body: string) => boolean;
  onAddValidationLog: (body: string) => boolean;
  onSaveHypothesisSnapshot: () => Promise<boolean>;
  onLoadExportHistory: () => Promise<boolean>;
  onCopyMarkdown: () => Promise<boolean>;
  // Collapse the panel into the canvas (a reopen affordance lives in the workspace). Optional so the
  // panel still renders standalone without a toggle.
  onCollapse?: () => void;
  onTogglePanelState?: () => void;
}

export function ThinkingPanel({
  hypothesis,
  selectedNode,
  mode,
  childNodes,
  visibleGhosts,
  selectedNodeComments,
  selectedNodeValidationLogs,
  hypothesisHistory,
  exportHistory,
  remoteSaveStatus,
  markdownDraft,
  panelState,
  richContent,
  onAddNode,
  onEditNode,
  onEditNodeDescription,
  onAddRichBlock,
  onUpdateRichBlock,
  onDeleteRichBlock,
  onUploadRichImageBlock,
  onDeleteNode,
  onAddNodeComment,
  onAddValidationLog,
  onSaveHypothesisSnapshot,
  onLoadExportHistory,
  onCopyMarkdown,
  onCollapse,
  onTogglePanelState,
}: ThinkingPanelProps) {
  const [isValidationPlanOpen, setIsValidationPlanOpen] = useState(false);
  const [isOrganizingOpen, setIsOrganizingOpen] = useState(false);
  const [isSubmapOpen, setIsSubmapOpen] = useState(false);
  const [isMarkdownOpen, setIsMarkdownOpen] = useState(false);
  const [markdownCopyStatus, setMarkdownCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [hypothesisSaveStatus, setHypothesisSaveStatus] = useState<'idle' | 'saved' | 'failed'>('idle');
  const [exportHistoryStatus, setExportHistoryStatus] = useState<'idle' | 'loaded' | 'failed'>('idle');
  const [newNodeLabel, setNewNodeLabel] = useState('');
  const [editNodeLabel, setEditNodeLabel] = useState(selectedNode.label);
  const [editDescription, setEditDescription] = useState(selectedNode.description ?? '');
  const [commentText, setCommentText] = useState('');
  const [validationLogText, setValidationLogText] = useState('');
  const validationPlanId = 'validation-plan';
  // Mode shapes which surface is brought to the front. The detailed tools stay available inside the
  // <details> for every mode; modes only promote the matching surface above it.
  const modeCopy: Record<Mode, string> = {
    発散: 'AI候補を広げ、まだ確定していない選択肢を並べる段階です。',
    深掘り: '選択した案を分解し、仮説と子ノードを掘り下げる段階です。',
    評価: '案を比較し、市場性・支払い意欲・検証容易性で優先順位を付ける段階です。',
    検証: '仮説を行動に変え、最初の検証アクションへ落とし込む段階です。',
  };
  const isDivergeMode = mode === '発散';
  const isEvaluateMode = mode === '評価';
  const isValidateMode = mode === '検証';
  const confidenceLabel = hypothesis.confidence === 'high' ? '高' : hypothesis.confidence === 'medium' ? '中' : '低';
  const evaluationItems = [
    { label: '市場性', value: confidenceLabel, reason: `${hypothesis.who}の課題頻度を確認する必要があります。` },
    { label: '支払い意欲', value: selectedNode.type === 'revenue' ? '中' : '低', reason: '予算部署と有料PoCの条件はまだ仮説です。' },
    { label: '検証容易性', value: '中', reason: `${hypothesis.validation}から小さく検証できます。` },
  ];
  const validationActions = [
    `ヒアリング: ${hypothesis.who}に30分で課題頻度、代替手段、支払い条件を確認する。`,
    `MVP: ${hypothesis.validation}を人力または既存ツールで再現し、価値だけを測る。`,
    `LP: ${selectedNode.label}の価値提案、想定価格、相談CTAを1ページで検証する。`,
  ];
  const nextThinkingItems = [
    ...hypothesis.openQuestions.slice(0, 3),
    ...childNodes.slice(0, 3).map((node) => `${node.label}を深掘り`),
    ...visibleGhosts.slice(0, 2).map((ghost) => `${ghost.label}を採用判断`),
  ].slice(0, 6);
  const organizingSuggestions = [
    `統合候補: ${childNodes[0]?.label ?? selectedNode.label} と ${visibleGhosts[0]?.label ?? '近いゴースト'} の重複を確認する。`,
    `クラスタ: 顧客、課題、解決策、収益モデルの4視点で枝を並べ直す。`,
    `退避候補: 根拠が弱い案は削除せず、検証後に戻せる保留扱いにする。`,
  ];
  const selectedHypothesisHistory = hypothesisHistory.filter((item) => item.nodeLocalId === selectedNode.id).slice(0, 5);

  useEffect(() => {
    setIsValidationPlanOpen(false);
    setIsOrganizingOpen(false);
    setIsSubmapOpen(false);
    setIsMarkdownOpen(false);
    setMarkdownCopyStatus('idle');
    setHypothesisSaveStatus('idle');
    setExportHistoryStatus('idle');
    setNewNodeLabel('');
    setEditNodeLabel(selectedNode.label);
    setEditDescription(selectedNode.description ?? '');
    setCommentText('');
  }, [selectedNode.id]);

  function handleAddNode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onAddNode(newNodeLabel)) setNewNodeLabel('');
  }

  function handleEditNode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onEditNode(editNodeLabel);
  }

  function handleEditDescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onEditNodeDescription(selectedNode.id, editDescription);
  }

  function handleValidationLogSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = validationLogText.trim();
    if (!text) return;

    if (onAddValidationLog(text)) setValidationLogText('');
  }

  function handleCommentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onAddNodeComment(commentText)) setCommentText('');
  }

  async function handleCopyMarkdown() {
    const copied = await onCopyMarkdown();
    setMarkdownCopyStatus(copied ? 'copied' : 'failed');
  }

  async function handleSaveHypothesisSnapshot() {
    setHypothesisSaveStatus('idle');
    const saved = await onSaveHypothesisSnapshot();
    setHypothesisSaveStatus(saved ? 'saved' : 'failed');
  }

  async function handleLoadExportHistory() {
    const loaded = await onLoadExportHistory();
    setExportHistoryStatus(loaded ? 'loaded' : 'failed');
  }

  if (panelState === 'mini') {
    return (
      <aside className="thinking-panel mini" data-mode={mode} aria-label="Thinking Panel">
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
        <span className="status-pill">{selectedNode.state === 'confirmed' ? '採用済み・仮説' : '仮説・未検証'}</span>
        <section className="panel-section">
          <h2>次の一手</h2>
          <button className="next-action" type="button" aria-controls={validationPlanId} aria-expanded={false} onClick={() => onTogglePanelState?.()}>
            <strong>5社ヒアリング案を作る</strong>
            <span>{hypothesis.validation}</span>
          </button>
        </section>
      </aside>
    );
  }

  return (
    <aside className="thinking-panel" data-mode={mode} aria-label="Thinking Panel">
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
      <span className="status-pill">{selectedNode.state === 'confirmed' ? '採用済み・仮説' : '仮説・未検証'}</span>

      <div className="mode-banner" role="note" aria-label="現在のモード">
        <strong className="mode-banner-name">{mode}モード</strong>
        <span>{modeCopy[mode]}</span>
      </div>

      <section className="panel-section node-detail" aria-label="選択ノードの詳細">
        <h2>詳細</h2>
        <p className={selectedNode.description ? 'node-detail-text' : 'node-detail-text empty'}>
          {selectedNode.description ?? '説明はまだありません。キャンバス上か下のノード操作から追記できます。'}
        </p>
        <dl className="node-detail-grid">
          <div>
            <dt>種類</dt>
            <dd>{nodeTypeLabel(selectedNode.type)}</dd>
          </div>
          <div>
            <dt>状態</dt>
            <dd>{nodeStateLabel(selectedNode.state)}</dd>
          </div>
          <div>
            <dt>確信度</dt>
            <dd>{confidenceLabelFor(selectedNode.confidence ?? 'unknown')}</dd>
          </div>
          <div>
            <dt>根拠</dt>
            <dd>{evidenceLevelLabel(selectedNode.evidenceLevel ?? 'assumption')}</dd>
          </div>
          <div>
            <dt>作成</dt>
            <dd>{selectedNode.createdBy === 'ai' ? 'AI候補から採用' : 'ユーザー作成'}</dd>
          </div>
          <div>
            <dt>子ノード</dt>
            <dd>{childNodes.length}件</dd>
          </div>
        </dl>
        {selectedNode.subitems?.length ? (
          <ul className="node-detail-list" aria-label="詳細項目">
            {selectedNode.subitems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {childNodes.length > 0 ? (
          <ul className="node-detail-list" aria-label="子ノード">
            {childNodes.map((node) => (
              <li key={node.id}>
                <strong>{node.label}</strong>
                <span>{node.description ?? nodeTypeLabel(node.type)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="panel-section">
        <h2>仮説</h2>
        <p>
          {hypothesis.who}では、{hypothesis.problem}。{hypothesis.solution}ことで、
          質問対応工数と新人教育コストを削減できるのではないか。最初の検証として、{hypothesis.validation}。
        </p>
        <button className="panel-toggle" type="button" onClick={handleSaveHypothesisSnapshot}>
          仮説を保存
        </button>
        {hypothesisSaveStatus !== 'idle' ? (
          <p className="panel-note">{hypothesisSaveStatus === 'saved' ? '仮説snapshotをDBに保存しました。' : 'DB未接続または保存に失敗しました。'}</p>
        ) : null}
      </section>

      <RichNodeEditor
        nodeId={selectedNode.id}
        richContent={richContent}
        onAddRichBlock={onAddRichBlock}
        onUpdateRichBlock={onUpdateRichBlock}
        onDeleteRichBlock={onDeleteRichBlock}
        onUploadRichImageBlock={onUploadRichImageBlock}
      />

      {isDivergeMode ? (
        <section className="panel-section mode-front diverge-candidates" aria-label="発散モードの候補">
          <h2>広げる候補</h2>
          <p className="panel-note">
            {visibleGhosts.length > 0
              ? `${visibleGhosts.length}件のAI候補が出ています。採用するまで正式ノードには入りません。`
              : 'まだ候補がありません。下のコマンドバーから候補生成を依頼してください。'}
          </p>
          {visibleGhosts.length > 0 ? (
            <ul className="diverge-candidate-list">
              {visibleGhosts.map((ghost) => (
                <li key={ghost.id}>
                  <strong>{ghost.label}</strong>
                  <span>{ghost.reason}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {isEvaluateMode ? (
        <section className="panel-section mode-front evaluate-front" aria-label="評価モードの評価指標">
          <h2>評価・確信度</h2>
          <EvaluationList evaluationItems={evaluationItems} />
          <div className="axis-map" aria-label="評価モード 市場性 × 検証容易性">
            <span className="axis-label axis-market">市場性</span>
            <span className="axis-label axis-validation">検証容易性</span>
            <span className="axis-dot selected">{selectedNode.label}</span>
            <span className="axis-dot secondary">検証候補</span>
          </div>
        </section>
      ) : null}

      {isValidateMode ? (
        <section className="panel-section mode-front validate-front" aria-label="検証モードの検証ログ">
          <h2>検証ログ</h2>
          <ValidationLogSection
            inputId="validate-mode-log-text"
            validationLogText={validationLogText}
            validationLogs={selectedNodeValidationLogs}
            onLogTextChange={setValidationLogText}
            onLogSubmit={handleValidationLogSubmit}
          />
        </section>
      ) : null}

      <section className="panel-section">
        <h2>AIからの問い</h2>
        {hypothesis.openQuestions.map((question) => (
          <div className="question" key={question}>
            {question}
          </div>
        ))}
      </section>

      <section className={['panel-section', isValidateMode ? 'mode-emphasis' : ''].join(' ').trim()}>
        <h2>次の一手</h2>
        <button
          className="next-action"
          aria-controls={validationPlanId}
          aria-expanded={isValidationPlanOpen}
          onClick={() => setIsValidationPlanOpen((current) => !current)}
        >
          <strong>5社ヒアリング案を作る</strong>
          <span>対象、30分質問、成功条件を整理します。候補ノードは採用後にこの仮説へ反映されます。</span>
        </button>
        {isValidationPlanOpen ? (
          <div className="validation-plan" id={validationPlanId}>
            <h3>30分で確認する質問</h3>
            <p>
              対象: {hypothesis.who}。最初の検証: {hypothesis.validation}。
            </p>
            <h3>検証アクション</h3>
            <ul>
              {validationActions.map((action) => (
                <li key={action}>{action}</li>
              ))}
            </ul>
            <h3>質問</h3>
            <ul>
              <li>現状の運用で一番重い質問は何ですか？</li>
              <li>代替手段で十分だと判断される条件は何ですか？</li>
              <li>支払い意思を判断する条件は何ですか？</li>
            </ul>
            <h3>成功条件</h3>
            <p>5社中2社以上が次回ヒアリングまたはPoC相談に進む。</p>
            <p className="validation-plan-note">これはローカルの検証メモで、参加者記録ではありません。</p>
          </div>
        ) : null}
      </section>

      <section className="panel-section node-ops" aria-label="ノード操作">
        <h2>ノード操作</h2>
        <form className="node-op-form" onSubmit={handleEditNode}>
          <label htmlFor="edit-node-label">表示名</label>
          <input id="edit-node-label" value={editNodeLabel} onChange={(event) => setEditNodeLabel(event.target.value)} />
          <button type="submit" disabled={editNodeLabel.trim().length === 0}>
            名前を更新
          </button>
        </form>
        <form className="node-op-form" onSubmit={handleEditDescription}>
          <label htmlFor="edit-node-description">詳細</label>
          <textarea
            id="edit-node-description"
            rows={3}
            value={editDescription}
            onChange={(event) => setEditDescription(event.target.value)}
          />
          <button type="submit">
            詳細を更新
          </button>
        </form>
        <form className="node-op-form" onSubmit={handleAddNode}>
          <label htmlFor="new-node-label">新しい子ノード</label>
          <input id="new-node-label" value={newNodeLabel} onChange={(event) => setNewNodeLabel(event.target.value)} />
          <button type="submit" disabled={newNodeLabel.trim().length === 0}>
            追加
          </button>
        </form>
        <button className="delete-node-action" type="button" onClick={onDeleteNode} disabled={selectedNode.id === 'root'}>
          削除
        </button>
      </section>

      <details className="panel-secondary">
        <summary>詳細ツール（評価・整理・ログ・出力）</summary>

        <section className="panel-section">
          <h2>評価・確信度</h2>
          <EvaluationList evaluationItems={evaluationItems} />
        </section>

        <section className="panel-section">
          <h2>2軸評価マップ</h2>
          <div className="axis-map" aria-label="市場性 × 検証容易性">
            <span className="axis-label axis-market">市場性</span>
            <span className="axis-label axis-validation">検証容易性</span>
            <span className="axis-dot selected">{selectedNode.label}</span>
            <span className="axis-dot secondary">検証候補</span>
          </div>
        </section>

        <section className="panel-section">
          <h2>整理AI</h2>
          <button className="panel-toggle" type="button" aria-expanded={isOrganizingOpen} onClick={() => setIsOrganizingOpen((current) => !current)}>
            整理案を見る
          </button>
          {isOrganizingOpen ? (
            <ul className="local-suggestion-list">
              {organizingSuggestions.map((suggestion) => (
                <li key={suggestion}>{suggestion}</li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="panel-section">
          <h2>サブマップ</h2>
          <button className="panel-toggle" type="button" aria-expanded={isSubmapOpen} onClick={() => setIsSubmapOpen((current) => !current)}>
            サブマップを開く
          </button>
          {isSubmapOpen ? (
            <div className="submap-preview">
              <h3>{selectedNode.label} 詳細サブマップ</h3>
              <ul>
                {(childNodes.length > 0 ? childNodes : [selectedNode]).map((node) => (
                  <li key={node.id}>{node.label}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        <section className="panel-section">
          <h2>検証ログ</h2>
          <ValidationLogSection
            inputId="validation-log-text"
            validationLogText={validationLogText}
            validationLogs={selectedNodeValidationLogs}
            onLogTextChange={setValidationLogText}
            onLogSubmit={handleValidationLogSubmit}
          />
        </section>

        <section className="panel-section">
          <h2>チームコメント</h2>
          <form className="node-op-form" onSubmit={handleCommentSubmit}>
            <label htmlFor="node-comment-text">ノードコメント</label>
            <input id="node-comment-text" value={commentText} onChange={(event) => setCommentText(event.target.value)} />
            <button type="submit" disabled={commentText.trim().length === 0}>
              コメントを追加
            </button>
          </form>
          <p className="panel-note">このノードに保存されているコメントです。DB同期済みのマップでは自動保存対象です。</p>
          {selectedNodeComments.length > 0 ? (
            <ul className="comment-list">
              {selectedNodeComments.map((comment) => (
                <li key={comment.id}>
                  <strong>{comment.commenterLabel}</strong>
                  <span>{comment.createdAtLabel}</span>
                  <p>{comment.body}</p>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="panel-section">
          <h2>次に考えること</h2>
          <div className="panel-chips">
            {nextThinkingItems.map((chip) => (
              <span className="chip chip-static" key={chip}>
                {chip}
              </span>
            ))}
          </div>
        </section>

        <section className="panel-section">
          <h2>保存復元契約</h2>
          <div className="integration-contract" aria-label="ブラウザ内保存復元">
            <strong>ブラウザ内に自動保存中</strong>
            <span>対象: {selectedNode.label} を含む現在のマップ</span>
            <span>状態: リロード後にこの端末で復元されます</span>
            <span>DB: {remoteSaveStatusLabel(remoteSaveStatus)}</span>
          </div>
          {remoteSaveStatus === 'conflict' ? (
            <p className="panel-note">DB保存が競合しました。キャンバス一覧でDB再同期するか、DBから復元して最新版を確認してください。</p>
          ) : (
            <p className="panel-note">ローカル保存は常に維持されます。DB連携済みの場合のみサーバーにも同期します。</p>
          )}
        </section>

        <section className="panel-section">
          <h2>仮説履歴</h2>
          {selectedHypothesisHistory.length > 0 ? (
            <ul className="local-suggestion-list">
              {selectedHypothesisHistory.map((item) => (
                <li key={item.id}>
                  {item.hypothesis.who}: {item.hypothesis.problem}
                </li>
              ))}
            </ul>
          ) : (
            <p className="panel-note">このノードのDB仮説履歴はまだありません。</p>
          )}
        </section>

        <section className="panel-section">
          <h2>Notion連携</h2>
          <div className="integration-contract" aria-label="Notion連携ローカル契約">
            <strong>Markdown外部保存はPost-MVPまで未接続</strong>
            <span>対象: {selectedNode.label} の仮説ドラフト</span>
            <span>認証: 未設定 / API送信なし</span>
            <button type="button" disabled>
              Notionへ保存
            </button>
          </div>
          <p className="panel-note">これはローカルの連携契約表示です。Notion認証情報、ワークスペースID、外部保存は扱いません。</p>
        </section>

        <section className="panel-section">
          <h2>Markdown出力</h2>
          <button className="panel-toggle" type="button" aria-expanded={isMarkdownOpen} onClick={() => setIsMarkdownOpen((current) => !current)}>
            Markdownを生成
          </button>
          {isMarkdownOpen ? (
            <div className="markdown-draft" aria-label="Markdown出力プレビュー">
              <pre>{markdownDraft}</pre>
              <button type="button" onClick={handleCopyMarkdown}>
                Markdownをコピー
              </button>
              <p className="panel-note">
                {markdownCopyStatus === 'copied'
                  ? 'Markdownをクリップボードにコピーしました。'
                  : markdownCopyStatus === 'failed'
                    ? 'クリップボードへコピーできませんでした。プレビュー本文を選択してコピーしてください。'
                    : '外部保存、実参加者証跡、Notion連携は含みません。'}
              </p>
              <button type="button" onClick={handleLoadExportHistory}>
                出力履歴を更新
              </button>
              {exportHistoryStatus === 'failed' ? <p className="panel-note">DB未接続または履歴取得に失敗しました。</p> : null}
              {exportHistory.length > 0 ? (
                <ul className="local-suggestion-list">
                  {exportHistory.map((item) => (
                    <li key={item.id}>
                      {item.title} / {item.format} / {item.createdAt}
                    </li>
                  ))}
                </ul>
              ) : exportHistoryStatus === 'loaded' ? (
                <p className="panel-note">出力履歴はまだありません。</p>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="panel-section">
          <h2>表示中のゴースト</h2>
          <p className="panel-note">{visibleGhosts.length}件。採用するまで正式ノードには入りません。</p>
        </section>
      </details>
    </aside>
  );
}

function remoteSaveStatusLabel(status: ThinkingPanelProps['remoteSaveStatus']) {
  switch (status) {
    case 'saving':
      return '保存中';
    case 'synced':
      return '同期済み';
    case 'conflict':
      return '競合';
    case 'failed':
      return '同期失敗';
    case 'unconfigured':
      return 'API未設定';
    case 'idle':
      return '未接続';
  }
}

function nodeTypeLabel(type: IdeaNode['type']) {
  switch (type) {
    case 'root':
      return 'テーマ';
    case 'customer':
      return '顧客';
    case 'problem':
      return '課題';
    case 'solution':
      return '解決策';
    case 'revenue':
      return '収益';
    case 'competitor':
      return '競合';
    case 'risk':
      return 'リスク';
    case 'mvp':
      return 'MVP';
    case 'learning':
      return '学び';
    case 'idea':
      return 'アイデア';
  }
}

function nodeStateLabel(state: IdeaNode['state']) {
  switch (state) {
    case 'confirmed':
      return '採用済み';
    case 'edited':
      return '編集済み';
    case 'hypothesis':
      return '仮説';
    case 'validating':
      return '検証中';
    case 'learned':
      return '学習済み';
    case 'rejected':
      return '却下';
    case 'focused':
      return '注目';
  }
}

function confidenceLabelFor(confidence: HypothesisSnapshot['confidence']) {
  switch (confidence) {
    case 'high':
      return '高';
    case 'medium':
      return '中';
    case 'low':
      return '低';
    case 'unknown':
      return '未設定';
  }
}

function evidenceLevelLabel(level: NonNullable<IdeaNode['evidenceLevel']>) {
  switch (level) {
    case 'none':
      return 'なし';
    case 'assumption':
      return '仮定';
    case 'interview':
      return 'ヒアリング';
    case 'landing_page':
      return 'LP検証';
    case 'paid_commitment':
      return '有償コミット';
  }
}

function formatDateTimeLabel(value: string) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Date(parsed).toISOString().slice(0, 16).replace('T', ' ');
}
