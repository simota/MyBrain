import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  LOCAL_RICH_OBJECT_STORAGE_PREFIX,
  MAX_RICH_IMAGE_BYTES,
  richBlockLabel,
  serializeRichBlockForEditing,
} from '../../domain/richContent';
import { deriveNodeDisplayMarker } from '../../domain/nodeContent';
import type {
  IdeaNode,
  NodeRichContent,
  RichAsset,
  RichBlock,
  RichBlockType,
} from '../../domain/types';
import type { RichImageUploadResult } from '../../state/useIdeaMap';

type AddableRichBlockType = Exclude<RichBlockType, 'image' | 'hypothesis' | 'evidence' | 'validation_action'>;

const richBlockTypes: AddableRichBlockType[] = [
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
    <section className="panel-section rich-editor" aria-label="ノードコンテナ">
      <h2>コンテナ</h2>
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
        <p className="panel-note">ブロックはまだありません。</p>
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
  selectedNode: IdeaNode;
  childNodes: IdeaNode[];
  panelState: 'mini' | 'detail';
  richContent: NodeRichContent;
  onEditNode: (label: string) => boolean;
  onEditNodeDescription: (nodeId: string, description: string) => boolean;
  onAddRichBlock: (nodeId: string, type: AddableRichBlockType, value: string) => boolean;
  onUpdateRichBlock: (nodeId: string, blockId: string, value: string) => boolean;
  onDeleteRichBlock: (nodeId: string, blockId: string) => boolean;
  onUploadRichImageBlock: (nodeId: string, file: File) => Promise<RichImageUploadResult>;
  // Collapse the panel into the canvas (a reopen affordance lives in the workspace). Optional so the
  // panel still renders standalone without a toggle.
  onCollapse?: () => void;
  onTogglePanelState?: () => void;
}

export function ThinkingPanel({
  selectedNode,
  childNodes,
  panelState,
  richContent,
  onEditNode,
  onEditNodeDescription,
  onAddRichBlock,
  onUpdateRichBlock,
  onDeleteRichBlock,
  onUploadRichImageBlock,
  onCollapse,
  onTogglePanelState,
}: ThinkingPanelProps) {
  const [editNodeLabel, setEditNodeLabel] = useState(selectedNode.label);
  const [editDescription, setEditDescription] = useState(selectedNode.description ?? '');

  useEffect(() => {
    setEditNodeLabel(selectedNode.label);
    setEditDescription(selectedNode.description ?? '');
  }, [selectedNode.id]);

  function handleTitleChange(value: string) {
    setEditNodeLabel(value);
    if (value.trim()) onEditNode(value);
  }

  function handleDescriptionChange(value: string) {
    setEditDescription(value);
    onEditNodeDescription(selectedNode.id, value);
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
        <span className="status-pill">{selectedNode.state === 'confirmed' ? '正式ノード・仮説' : '仮説・未検証'}</span>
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
      <span className="status-pill">{selectedNode.state === 'confirmed' ? '正式ノード・仮説' : '仮説・未検証'}</span>

      <section className="panel-section node-detail" aria-label="選択ノードの基本情報">
        <h2>基本情報</h2>
        <div className="node-detail-form">
          <label htmlFor="edit-node-title">タイトル</label>
          <input id="edit-node-title" value={editNodeLabel} onChange={(event) => handleTitleChange(event.target.value)} />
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
        {selectedNode.subitems?.length ? (
          <ul className="node-detail-list" aria-label="詳細項目">
            {selectedNode.subitems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {childNodes.length > 0 ? (
          <ul className="node-detail-list" aria-label="仮説枝">
            {childNodes.map((node) => (
              <li key={node.id}>
                <strong>{node.label}</strong>
                <span>{node.description ?? deriveNodeDisplayMarker(node).label}</span>
              </li>
            ))}
          </ul>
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

    </aside>
  );
}
