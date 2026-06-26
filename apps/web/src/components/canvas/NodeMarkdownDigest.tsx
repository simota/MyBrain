import { buildNodeMarkdownDigest, type NodeMarkdownDigestDensity, type NodeMarkdownDigestItem } from '../../domain/nodeMarkdownDigest';

interface NodeMarkdownDigestProps {
  body: string;
  density: NodeMarkdownDigestDensity;
}

export function NodeMarkdownDigest({ body, density }: NodeMarkdownDigestProps) {
  const digest = buildNodeMarkdownDigest(body, density);
  if (digest.items.length === 0) return null;

  return (
    <div className="node-markdown-digest" data-density={density}>
      {digest.items.map((item, index) => renderDigestItem(item, index))}
    </div>
  );
}

function renderDigestItem(item: NodeMarkdownDigestItem, index: number) {
  switch (item.kind) {
    case 'heading':
      return (
        <strong className="node-markdown-digest-item node-markdown-digest-heading" data-kind={item.kind} key={`${item.kind}-${index}`}>
          {item.text}
        </strong>
      );
    case 'task':
      return (
        <span className="node-markdown-digest-item" data-kind={item.kind} key={`${item.kind}-${index}`}>
          <span className="node-markdown-digest-check" aria-hidden="true">□</span>
          <span>{item.text}</span>
        </span>
      );
    case 'taskProgress':
      return (
        <span className="node-markdown-digest-chip" data-kind={item.kind} key={`${item.kind}-${index}`}>
          完了 {item.completed}/{item.total}
        </span>
      );
    case 'quote':
      return (
        <span className="node-markdown-digest-item" data-kind={item.kind} key={`${item.kind}-${index}`}>
          <span aria-hidden="true">“</span>
          <span>{item.text}</span>
        </span>
      );
    case 'paragraph':
      return (
        <span className="node-markdown-digest-item" data-kind={item.kind} key={`${item.kind}-${index}`}>
          {item.text}
        </span>
      );
    case 'table':
      return (
        <span className="node-markdown-digest-chip node-markdown-digest-table" data-kind={item.kind} key={`${item.kind}-${index}`}>
          <span>表 {item.rows}x{item.columns}</span>
          {item.sample.length > 0 ? (
            <span className="node-markdown-digest-sample">
              {item.header.slice(0, 2).join(' / ')}: {item.sample.slice(0, 2).join(' / ')}
            </span>
          ) : null}
        </span>
      );
    case 'code':
      return (
        <span className="node-markdown-digest-chip node-markdown-digest-code" data-kind={item.kind} key={`${item.kind}-${index}`}>
          <span>{item.language ? `${item.language} ` : ''}code {item.lines}行</span>
          {item.preview.map((line, lineIndex) => (
            <code key={`${line}-${lineIndex}`}>{line}</code>
          ))}
        </span>
      );
    case 'image':
      return (
        <span className="node-markdown-digest-chip" data-kind={item.kind} key={`${item.kind}-${index}`}>
          画像 {item.alt}
        </span>
      );
    case 'more':
      return (
        <span className="node-markdown-digest-chip" data-kind={item.kind} key={`${item.kind}-${index}`} aria-label={`${item.count} 件の追加ブロック`}>
          +{item.count}
        </span>
      );
  }
}
