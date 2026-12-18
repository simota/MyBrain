import { displayFilters, type DisplayFilterId } from '../../data/constants';
import { useMemo, useState, type PointerEvent } from 'react';
import type { TreeLayout } from '../../domain/treeLayout';
import type { CanvasSize, Viewport } from './MindMapCanvas.geometry';

interface CanvasViewOptionsProps {
  displayFilter: DisplayFilterId;
  showNodeDetails: boolean;
  onSelectDisplayFilter: (filter: DisplayFilterId) => void;
  onToggleNodeDetails: () => void;
}

/** How much of the tree is shown: how many levels, and whether cards carry their notes. */
export function CanvasViewOptions({ displayFilter, showNodeDetails, onSelectDisplayFilter, onToggleNodeDetails }: CanvasViewOptionsProps) {
  return (
    <div className="canvas-view-options">
      <div role="group" aria-label="表示する階層">
        {displayFilters.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.id === displayFilter}
            title={item.description}
            onClick={() => onSelectDisplayFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <button type="button" aria-pressed={showNodeDetails} title="概要や本文をノードに表示する" onClick={onToggleNodeDetails}>
        詳細
      </button>
    </div>
  );
}

interface MapOverviewProps {
  layout: TreeLayout;
  links: { id: string; d: string; color?: string }[];
  viewport: Viewport;
  size: CanvasSize;
  selectedId: string;
  onCenter: (x: number, y: number) => void;
}

export function MapOverview({ layout, links, viewport, size, selectedId, onCenter }: MapOverviewProps) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [dragging, setDragging] = useState(false);
  // The map itself is redrawn only when it changes; panning and zooming move just the window over it.
  const plane = useMemo(() => {
    const colors = new Map(links.map((link) => [link.id, link.color]));
    return (
      <>
        {links.map((link) => (
          <path key={link.id} d={link.d} fill="none" stroke={link.color ?? 'var(--color-text-secondary)'}
            opacity=".65" vectorEffect="non-scaling-stroke" />
        ))}
        {[...layout.boxes].map(([id, box]) => (
          <rect key={id} x={box.x} y={box.y} width={box.width} height={box.height} rx={8}
            fill={colors.get(id) ?? 'var(--color-text-secondary)'} opacity={id === selectedId ? 1 : .72} />
        ))}
      </>
    );
  }, [layout, links, selectedId]);
  const { left, top, right, bottom } = layout.bounds;
  const { zoom, panX, panY } = viewport;
  const x = -panX / zoom;
  const y = -panY / zoom;
  const width = size.width / zoom;
  const height = size.height / zoom;
  const clipped = x > left || y > top || x + width < right || y + height < bottom;
  if (!clipped && !dragging && !expanded) return null;

  const open = expanded ?? (size.width >= 720 && size.height >= 540);
  const selected = layout.boxes.get(selectedId);
  const padding = Math.max(right - left, bottom - top) * .055;
  const viewBox = [left - padding, top - padding, right - left + 2 * padding, bottom - top + 2 * padding].join(' ');
  function move(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    onCenter(Math.max(left, Math.min(point.x, right)), Math.max(top, Math.min(point.y, bottom)));
  }
  return (
    <div className="map-overview" role="group" aria-label="ミニマップ" onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onPointerDown={(event) => event.stopPropagation()}>
      <button type="button" aria-expanded={open} aria-label={open ? 'ミニマップを閉じる' : 'ミニマップを開く'}
        title={open ? 'ミニマップを閉じる' : 'ミニマップを開く'} onClick={() => setExpanded(!open)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17M15 5v17" />
        </svg>
        {open && <><span>{layout.boxes.size} ノード</span><span>−</span></>}
      </button>
      {open && (
        <svg className="overview-plane" viewBox={viewBox} role="button" tabIndex={0}
          aria-label="矢印キーで移動、Enterで選択ノードを中央に表示"
          onKeyDown={(event) => {
            const step = .35;
            const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
            const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
            if (dx || dy) {
              onCenter(Math.max(left, Math.min(right, x + width * (.5 + dx))), Math.max(top, Math.min(bottom, y + height * (.5 + dy))));
            } else if (selected && (event.key === 'Enter' || event.key === ' ')) {
              onCenter(selected.x + selected.width / 2, selected.y + selected.height / 2);
            } else return;
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
            move(event);
          }}
          onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event); }}
          onLostPointerCapture={() => setDragging(false)}>
          {plane}
          <rect className="overview-window" x={x} y={y} width={width} height={height} vectorEffect="non-scaling-stroke" />
          {selected && <circle cx={selected.x + selected.width / 2} cy={selected.y + selected.height / 2} r={padding * .45}
            stroke="var(--color-surface)" fill="var(--color-primary)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        </svg>
      )}
    </div>
  );
}

type Side = 'left' | 'right' | 'top' | 'bottom';
const SIDE_LABELS: Record<Side, { arrow: string; words: string }> = {
  left: { arrow: '←', words: '左' },
  right: { arrow: '→', words: '右' },
  top: { arrow: '↑', words: '上' },
  bottom: { arrow: '↓', words: '下' },
};

interface OffscreenCuesProps {
  layout: TreeLayout;
  viewport: Viewport;
  size: CanvasSize;
  onReveal: (x: number, y: number) => void;
}

/**
 * Says at each edge how many cards lie wholly beyond it. When a map does not fit at a readable size,
 * the part of it out of view gave no sign that it existed. Pressing a cue brings the nearest of those
 * cards to the middle, so repeated presses walk out to the far end.
 */
export function OffscreenCues({ layout, viewport, size, onReveal }: OffscreenCuesProps) {
  const sides = useMemo(() => {
    const { zoom, panX, panY } = viewport;
    const view = { left: -panX / zoom, top: -panY / zoom, right: (size.width - panX) / zoom, bottom: (size.height - panY) / zoom };
    const middle = { x: (view.left + view.right) / 2, y: (view.top + view.bottom) / 2 };
    const found = new Map<Side, { count: number; nearest: { x: number; y: number; distance: number } }>();
    for (const box of layout.boxes.values()) {
      const side: Side | null = box.x + box.width < view.left ? 'left'
        : box.x > view.right ? 'right'
          : box.y + box.height < view.top ? 'top'
            : box.y > view.bottom ? 'bottom' : null;
      if (!side) continue;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const distance = Math.hypot(point.x - middle.x, point.y - middle.y);
      const current = found.get(side);
      if (!current) found.set(side, { count: 1, nearest: { ...point, distance } });
      else {
        current.count += 1;
        if (distance < current.nearest.distance) current.nearest = { ...point, distance };
      }
    }
    return found;
  }, [layout, viewport, size]);

  if (sides.size === 0) return null;
  return (
    <div className="offscreen-cues">
      {[...sides].map(([side, { count, nearest }]) => (
        <button key={side} type="button" className={`offscreen-cue offscreen-cue-${side}`}
          aria-label={`${SIDE_LABELS[side].words}に見えていないノードが${count}個あります。近いものを表示`}
          title={`${SIDE_LABELS[side].words}に${count}個のノード。押すと近いものを表示`}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={() => onReveal(nearest.x, nearest.y)}>
          <span aria-hidden="true">{SIDE_LABELS[side].arrow}</span>
          {count}
        </button>
      ))}
    </div>
  );
}
