import type { IdeaNode } from '../../domain/types';

interface MindMapNodeProps {
  node: IdeaNode;
  isRelated: boolean;
  isSelected: boolean;
  onSelect: (nodeId: string) => void;
}

export function MindMapNode({ node, isRelated, isSelected, onSelect }: MindMapNodeProps) {
  const variant = node.type === 'root' ? 'root' : isSelected ? 'focus' : node.subitems ? 'child' : 'standard';
  const classes = ['map-node', variant, node.tone ?? 'default', isRelated ? 'related' : 'dimmed'].join(' ');

  return (
    <button className={classes} style={node.position} type="button" onClick={() => onSelect(node.id)} aria-pressed={isSelected}>
      <span className="node-title">
        {node.icon ? <span className="node-icon">{node.icon}</span> : null}
        {node.label}
      </span>
      {node.description ? <small>{node.description}</small> : null}
      {node.subitems?.map((subitem) => (
        <span className="node-subitem" key={subitem}>
          {subitem}
        </span>
      ))}
    </button>
  );
}
