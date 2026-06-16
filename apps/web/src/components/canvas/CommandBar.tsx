import { baseSuggestionChips } from '../../data/constants';
import type { IdeaNode } from '../../domain/types';
import type { AiRequestStatus } from '../../state/useIdeaMap';

interface CommandBarProps {
  selectedNode: IdeaNode;
  acceptedCount: number;
  aiRequestStatus: AiRequestStatus;
  onRequestGhosts: () => Promise<void>;
}

const statusText: Record<AiRequestStatus, string> = {
  idle: '送信すると採用前の候補だけを更新します。',
  loading: 'AI候補を作成中です。',
  ready: 'ゴースト候補を更新しました。採用するまで正式ノードではありません。',
  empty: '候補を取得できませんでした。確認済みノードは変更していません。',
};

export function CommandBar({ selectedNode, acceptedCount, aiRequestStatus, onRequestGhosts }: CommandBarProps) {
  const chips = selectedNode.id === 'faq' ? baseSuggestionChips : ['関連前提を確認', '検証質問に変換', '弱点を出す', '次の一手へ'];
  const isLoading = aiRequestStatus === 'loading';

  return (
    <div className="command-bar" aria-label="Command Bar">
      <div className="chips">
        {chips.map((chip) => (
          <button className="chip" key={chip}>
            {chip}
          </button>
        ))}
      </div>
      <div className="command-input">
        <span>
          AIに依頼：{selectedNode.label}を高単価BtoBに寄せて
          {acceptedCount > 0 ? `（採用済み ${acceptedCount} 件）` : ''}
        </span>
        <button type="button" onClick={onRequestGhosts} disabled={isLoading} aria-describedby="command-status">
          {isLoading ? '作成中' : '送信'}
        </button>
      </div>
      <p id="command-status" className="command-status" aria-live="polite" aria-atomic="true">
        {statusText[aiRequestStatus]}
      </p>
    </div>
  );
}
