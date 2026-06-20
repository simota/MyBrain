import { useState } from 'react';
import { promptActions, type PromptActionId } from '../../data/constants';
import type { IdeaNode, Mode } from '../../domain/types';
import type { AiRequestStatus } from '../../state/useIdeaMap';

interface CommandBarProps {
  selectedNode: IdeaNode;
  acceptedCount: number;
  aiRequestStatus: AiRequestStatus;
  mode: Mode;
  selectedPromptActionId: PromptActionId;
  onSelectPromptAction: (actionId: PromptActionId) => void;
  onRequestGhosts: () => Promise<void>;
}

const statusText: Record<AiRequestStatus, string> = {
  idle: '送信すると採用前の候補だけを更新します。',
  loading: 'AI候補を作成中です。',
  ready: 'ゴースト候補を更新しました。採用するまで正式ノードではありません。',
  empty: '候補を取得できませんでした。確認済みノードは変更していません。',
  unavailable: '候補生成を完了できませんでした。確認済みノードは変更していません。',
};

export function CommandBar({
  selectedNode,
  acceptedCount,
  aiRequestStatus,
  mode,
  selectedPromptActionId,
  onSelectPromptAction,
  onRequestGhosts,
}: CommandBarProps) {
  const selectedPromptAction = promptActions.find((action) => action.id === selectedPromptActionId) ?? promptActions[0];
  const isLoading = aiRequestStatus === 'loading';
  // In 発散 (diverge) mode the command bar nudges the user to generate more candidates.
  const isDivergeMode = mode === '発散';
  // The command bar defaults to a compact launcher; the full panel opens on demand.
  const [isExpanded, setIsExpanded] = useState(false);

  if (!isExpanded) {
    return (
      <div className={['command-bar collapsed', isDivergeMode ? 'diverge' : ''].join(' ').trim()} aria-label="Command Bar">
        <button
          type="button"
          className="command-launcher"
          data-command-trigger="true"
          aria-expanded={false}
          onClick={() => setIsExpanded(true)}
        >
          <span className="node-icon" aria-hidden="true">✦</span>
          {isDivergeMode ? '発散モード：候補をもっと広げる' : 'AIに提案を依頼'}
          <span className="command-launcher-perspective">観点：{selectedPromptAction.label}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="command-bar" aria-label="Command Bar">
      <div className="command-bar-head">
        <span className="chips-label" id="chips-label">
          {isDivergeMode ? '発散モード：観点を変えて候補を広げましょう' : 'どの観点でAIに提案させますか'}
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
      <div className="chips" role="group" aria-label="AIに提案させる観点">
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
          AIに依頼：{selectedNode.label}で{selectedPromptAction.command}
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
          <kbd>送信</kbd> ボタン、または <kbd>Space</kbd> キーでAI候補（ゴースト）が表示されます。
        </p>
      ) : null}
      <details className="shortcut-legend">
        <summary>⌨ キーボード操作</summary>
        <ul>
          <li><kbd>⌘/Ctrl</kbd>+<kbd>K</kbd> 送信ボタンへ移動</li>
          <li><kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd> 次／前のノードを選択</li>
          <li><kbd>Enter</kbd> 子ノードを追加（そのまま入力）</li>
          <li><kbd>Delete</kbd> 選択ノードを削除</li>
          <li><kbd>Space</kbd> AI候補を要求</li>
          <li><kbd>←</kbd><kbd>↑</kbd><kbd>→</kbd><kbd>↓</kbd> 選択を移動（↑親／↓子／←→兄弟）</li>
          <li><kbd>Alt</kbd>+矢印 選択ノードを微移動</li>
        </ul>
      </details>
    </div>
  );
}
