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
  loading: 'AI候補を作成中です。',
  ready: 'ゴースト候補を更新しました。採用するまで正式ノードではありません。',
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

  return (
    <div className="command-bar" aria-label="Command Bar">
      <div className="chips">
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
    </div>
  );
}
