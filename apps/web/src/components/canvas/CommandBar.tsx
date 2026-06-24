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
  idle: '生成するとゴースト候補だけを更新します。',
  loading: 'ゴースト候補を作成中です。',
  ready: 'ゴースト候補を更新しました。正式化するまで正式ノードではありません。',
  empty: 'ゴースト候補を取得できませんでした。正式ノードは変更していません。',
  unavailable: 'ゴースト候補の生成を完了できませんでした。正式ノードは変更していません。',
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
          ゴースト候補を作成
          <span className="command-launcher-perspective">観点：{selectedPromptAction.label}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="command-bar" aria-label="Command Bar">
      <div className="command-bar-head">
        <span className="chips-label" id="chips-label">
          発散・深掘り・評価・検証のどの観点で考えますか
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
          {acceptedCount > 0 ? `（正式化 ${acceptedCount} 件）` : ''}
        </span>
        <button
          type="button"
          onClick={onRequestGhosts}
          disabled={isLoading}
          aria-describedby="command-status"
          data-command-trigger="true"
        >
          {isLoading ? '作成中' : '候補を生成'}
        </button>
      </div>
      <p id="command-status" className="command-status" aria-live="polite" aria-atomic="true">
        {statusText[aiRequestStatus]}
      </p>
      {aiRequestStatus === 'idle' ? (
        <p className="command-hint">
          <kbd>候補を生成</kbd> ボタン、または <kbd>Space</kbd> キーでゴースト候補が表示されます。
        </p>
      ) : null}
      <details className="shortcut-legend">
        <summary>⌨ キーボード操作</summary>
        <ul>
          <li><kbd>⌘/Ctrl</kbd>+<kbd>K</kbd> 候補生成へ移動</li>
          <li><kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd> 次／前のノードを選択</li>
          <li><kbd>Enter</kbd> ノードを追加（そのまま入力）</li>
          <li><kbd>Delete</kbd> 選択ノードを削除</li>
          <li><kbd>Space</kbd> ゴースト候補を作成</li>
          <li><kbd>←</kbd><kbd>↑</kbd><kbd>→</kbd><kbd>↓</kbd> 選択を移動（↑親／↓子／←→兄弟）</li>
          <li><kbd>Alt</kbd>+矢印 選択ノードを微移動</li>
        </ul>
      </details>
    </div>
  );
}
