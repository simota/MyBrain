import { baseSuggestionChips } from '../../data/constants';
import type { IdeaNode } from '../../domain/types';

interface CommandBarProps {
  selectedNode: IdeaNode;
  acceptedCount: number;
}

export function CommandBar({ selectedNode, acceptedCount }: CommandBarProps) {
  const chips = selectedNode.id === 'faq' ? baseSuggestionChips : ['関連前提を確認', '検証質問に変換', '弱点を出す', '次の一手へ'];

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
        <button>送信</button>
      </div>
    </div>
  );
}
