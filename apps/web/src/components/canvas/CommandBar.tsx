import { useState } from 'react';
import { promptActions, type PromptActionId } from '../../data/constants';
import type { IdeaNode } from '../../domain/types';
import type { AiRequestStatus } from '../../state/useIdeaMap';

interface CommandBarProps {
  selectedNode: IdeaNode;
  acceptedCount: number;
  aiRequestStatus: AiRequestStatus;
  selectedPromptActionId: PromptActionId;
  onSelectPromptAction: (actionId: PromptActionId) => void;
  onRequestGhosts: () => Promise<void>;
}

const statusText: Record<AiRequestStatus, string> = {
  idle: '送信すると採用前の候補だけを更新します。',
  loading: '候補を作成中です。',
  ready: '候補を更新しました。採用するまで正式ノードではありません。',
  empty: '候補を取得できませんでした。確認済みノードは変更していません。',
  unavailable: '候補生成を完了できませんでした。確認済みノードは変更していません。',
};

export function CommandBar({
  selectedNode,
  acceptedCount,
  aiRequestStatus,
  selectedPromptActionId,
  onSelectPromptAction,
  onRequestGhosts,
}: CommandBarProps) {
  const selectedPromptAction = promptActions.find((action) => action.id === selectedPromptActionId) ?? promptActions[0];
  const isLoading = aiRequestStatus === 'loading';
  // The command bar defaults to a compact launcher; the full panel opens on demand.
  const [isExpanded, setIsExpanded] = useState(false);

  if (!isExpanded) {
    return (
      <div className="command-bar collapsed" aria-label="Command Bar">
        <button
          type="button"
          className="command-launcher"
          data-command-trigger="true"
          aria-expanded={false}
          onClick={() => setIsExpanded(true)}
        >
          <span className="node-icon" aria-hidden="true">✦</span>
          候補を作成
          <span className="command-launcher-perspective">観点：{selectedPromptAction.label}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="command-bar" aria-label="Command Bar">
      <div className="command-bar-head">
        <span className="chips-label" id="chips-label">
          どの観点で候補を作りますか
        </span>
        <button
          type="button"
          className="command-collapse"
          aria-expanded
          onClick={() => setIsExpanded(false)}
        >
          最小化
        </button>
      </div>
      <div className="chips" role="group" aria-label="候補を作る観点">
        {promptActions.map((action) => (
          <button
            className={['chip', action.id === selectedPromptActionId ? 'active' : ''].join(' ')}
            key={action.id}
            type="button"
            aria-pressed={action.id === selectedPromptActionId}
            onClick={() => onSelectPromptAction(action.id)}
          >
            {action.label}
          </button>
        ))}
      </div>
      <div className="command-input">
        <span>
          <strong className="command-perspective">観点：{selectedPromptAction.label}</strong>
          {selectedNode.label}で{selectedPromptAction.command}
          {acceptedCount > 0 ? `（採用済み ${acceptedCount} 件）` : ''}
        </span>
        <button
          type="button"
          onClick={onRequestGhosts}
          disabled={isLoading}
          aria-describedby="command-status"
          data-command-trigger="true"
        >
          {isLoading ? '作成中' : '送信'}
        </button>
      </div>
      <p id="command-status" className="command-status" aria-live="polite" aria-atomic="true">
        {statusText[aiRequestStatus]}
      </p>
      {aiRequestStatus === 'idle' ? (
        <p className="command-hint">
          <kbd>送信</kbd> ボタン、または <kbd>Space</kbd> キーで採用前の候補が表示されます。
        </p>
      ) : null}
      <details className="shortcut-legend">
        <summary>⌨ キーボード操作</summary>
        <ul>
          <li><kbd>⌘/Ctrl</kbd>+<kbd>K</kbd> 送信ボタンへ移動</li>
          <li><kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd> 次／前のノードを選択</li>
          <li><kbd>Enter</kbd> 子ノードを追加（そのまま入力）</li>
          <li><kbd>Delete</kbd> 選択ノードを削除</li>
          <li><kbd>Space</kbd> 採用前の候補を作成</li>
          <li><kbd>←</kbd><kbd>↑</kbd><kbd>→</kbd><kbd>↓</kbd> 選択を移動（↑親／↓子／←→兄弟）</li>
          <li><kbd>Alt</kbd>+矢印 選択ノードを微移動</li>
        </ul>
      </details>
    </div>
  );
}
