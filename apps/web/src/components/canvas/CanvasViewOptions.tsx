import { displayFilters, type DisplayFilterId } from '../../data/constants';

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
