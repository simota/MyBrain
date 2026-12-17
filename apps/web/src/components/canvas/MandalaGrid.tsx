import { memo } from 'react';
import type { MandalaBlock } from '../../domain/mandalaLayout';

interface MandalaGridProps {
  blocks: MandalaBlock[];
  labelOf: (id: string) => string;
  onCenter: (nodeId: string) => void;
  onAdd: (parentId: string) => void;
}

/** What the mandala draws around the cards: its squares, the name repeated in the middle of each, and the empty cells. */
export const MandalaGrid = memo(function MandalaGrid({ blocks, labelOf, onCenter, onAdd }: MandalaGridProps) {
  return blocks.map(({ headId, isCenter, frame, middle, empty }, index) => (
    <div key={index} className={isCenter ? 'mandala-block center' : 'mandala-block'} style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}>
      {headId !== null && !isCenter && (
        <button
          type="button"
          // Space does the same from the keyboard, so these never lengthen the Tab order.
          tabIndex={-1}
          className="mandala-head"
          aria-label={`「${labelOf(headId)}」を中心にする`}
          title={`「${labelOf(headId)}」を中心にする`}
          style={{ left: middle.x - frame.x, top: middle.y - frame.y }}
          onClick={() => onCenter(headId)}
        >
          <span>{labelOf(headId)}</span>
        </button>
      )}
      {empty.map((cell, cellIndex) => (
        <div key={`${cell.x},${cell.y}`} className="mandala-cell" style={{ left: cell.x - frame.x, top: cell.y - frame.y }}>
          {cellIndex === 0 && headId !== null && (
            <button type="button" tabIndex={-1} className="mandala-add" aria-label={`「${labelOf(headId)}」のマスに追加`} title={`「${labelOf(headId)}」のマスに追加`} onClick={() => onAdd(headId)}>
              ＋
            </button>
          )}
        </div>
      ))}
    </div>
  ));
});
