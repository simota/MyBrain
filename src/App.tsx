import { useMemo, useState, type CSSProperties } from 'react';
import tokens from '../design_tokens.json';

type CssVars = CSSProperties & Record<`--${string}`, string>;
type NodeType = 'root' | 'idea' | 'customer' | 'problem' | 'solution' | 'competitor' | 'risk' | 'mvp';
type NodeState = 'suggestion' | 'confirmed' | 'edited' | 'hypothesis' | 'rejected';
type CreatedBy = 'user' | 'ai';
type Confidence = 'unknown' | 'low' | 'medium' | 'high';
type NodeTone = 'green' | 'purple' | 'amber' | 'blue' | 'danger' | 'default';

interface IdeaNode {
  id: string;
  label: string;
  type: NodeType;
  state: NodeState;
  description?: string;
  position: NodePosition;
  parentId?: string;
  createdBy: CreatedBy;
  confidence?: Confidence;
  evidenceLevel?: 'none' | 'assumption' | 'interview';
  tone?: NodeTone;
  icon?: string;
  subitems?: string[];
}

interface GhostSuggestion {
  id: string;
  label: string;
  type: NodeType;
  reason: string;
  position: NodePosition;
  parentId: string;
  tone?: NodeTone;
}

interface NodePosition {
  left?: string;
  right?: string;
  top?: string;
  bottom?: string;
}

interface HypothesisSnapshot {
  who: string;
  problem: string;
  solution: string;
  validation: string;
  confidence: Confidence;
  openQuestions: string[];
}

const modes = ['発散', '深掘り', '評価', '検証'];
const navItems = ['＋', 'マップ', 'アイデア', 'メモ', '検索'];
const baseSuggestionChips = ['顧客を具体化', '競合を洗い出す', 'MVPを小さくする', '高単価化する'];

const initialNodes: IdeaNode[] = [
  makeNode('root', 'AI BtoB SaaS', 'root', { left: '46%', top: '9%' }, {
    description: '中心テーマ',
    icon: '⚛',
  }),
  makeNode('sales', '営業支援', 'idea', { left: '22%', top: '8%' }, {
    description: '提案書生成AI / 顧客分析AI',
    tone: 'green',
  }),
  makeNode('recruiting', '採用支援', 'idea', { left: '22%', top: '22%' }, {
    description: '面接要約AI / 候補者マッチング',
    tone: 'purple',
  }),
  makeNode('reports', '業界特化レポートAI', 'idea', { right: '9%', top: '8%' }, {
    description: '市場予測AI',
    tone: 'amber',
  }),
  makeNode('subsidy', '補助金申請AI', 'idea', { right: '9%', top: '24%' }, {
    description: '要件チェック / 申請書ドラフト',
    tone: 'blue',
  }),
  makeNode('faq', '社内FAQ AI', 'idea', { left: '45%', top: '31%' }, {
    description: '仮説・未検証',
    icon: '💬',
    state: 'hypothesis',
  }),
  makeNode('customer', '顧客', 'customer', { left: '18%', bottom: '22%' }, {
    icon: '👥',
    parentId: 'faq',
    subitems: ['50〜300名企業', '情シス', 'バックオフィス'],
    tone: 'green',
  }),
  makeNode('problem', '課題', 'problem', { left: '43%', bottom: '22%' }, {
    icon: '⚠',
    parentId: 'faq',
    subitems: ['情報が散在', '同じ質問が何度も来る', '新人教育に時間'],
    tone: 'danger',
  }),
  makeNode('solution', '解決策', 'solution', { right: '11%', bottom: '22%' }, {
    icon: '💡',
    parentId: 'faq',
    subitems: ['Slack連携', 'Notion連携', '社内文書検索'],
    tone: 'purple',
  }),
];

const initialGhosts: GhostSuggestion[] = [
  makeGhost('ghost-competition', '競合を考える', 'competitor', { left: '12%', top: '36%' }, 'faq', '既存SaaSだけでなく、Notion検索や人力対応も代替になり得ます。'),
  makeGhost('ghost-barrier', '導入障壁', 'risk', { left: '22%', top: '46%' }, 'faq', '文書整備や権限管理が初期導入の重さになりそうです。', 'danger'),
  makeGhost('ghost-mvp', 'MVPを考える', 'mvp', { right: '7%', top: '36%' }, 'faq', '最初は手動Botで問い合わせ削減の手応えを測れます。', 'purple'),
  makeGhost('ghost-willingness', '支払い意欲', 'risk', { right: '16%', top: '46%' }, 'faq', '予算部署と有料PoCへの温度感が未検証です。', 'amber'),
];

const cssVars: CssVars = {
  '--color-bg': tokens.colors.background,
  '--color-surface': tokens.colors.surface,
  '--color-text': tokens.colors.textPrimary,
  '--color-text-secondary': tokens.colors.textSecondary,
  '--color-border': tokens.colors.border,
  '--color-primary': tokens.colors.primary,
  '--color-primary-soft': tokens.colors.primarySoft,
  '--color-success': tokens.colors.success,
  '--color-warning': tokens.colors.warning,
  '--color-danger': tokens.colors.danger,
  '--color-purple': tokens.colors.purple,
  '--color-ghost': tokens.colors.ghostNode,
  '--radius-sm': `${tokens.radius.sm}px`,
  '--radius-md': `${tokens.radius.md}px`,
  '--radius-lg': `${tokens.radius.lg}px`,
  '--radius-xl': `${tokens.radius.xl}px`,
  '--shadow-soft': tokens.shadow.soft,
  '--shadow-focus': tokens.shadow.focus,
  '--node-width': `${tokens.node.normal.width}px`,
  '--node-height': `${tokens.node.normal.height}px`,
  '--node-focused-width': `${tokens.node.focused.width}px`,
  '--node-focused-height': `${tokens.node.focused.height}px`,
  '--font-family': tokens.typography.fontFamily,
};

function makeNode(
  id: string,
  label: string,
  type: NodeType,
  position: NodePosition,
  overrides: Partial<IdeaNode> = {},
): IdeaNode {
  return {
    id,
    label,
    type,
    position,
    state: 'confirmed',
    createdBy: 'ai',
    confidence: 'unknown',
    evidenceLevel: 'assumption',
    ...overrides,
  };
}

function makeGhost(
  id: string,
  label: string,
  type: NodeType,
  position: NodePosition,
  parentId: string,
  reason: string,
  tone: NodeTone = 'blue',
): GhostSuggestion {
  return { id, label, type, position, parentId, reason, tone };
}

function App() {
  const [nodes, setNodes] = useState<IdeaNode[]>(initialNodes);
  const [ghosts, setGhosts] = useState<GhostSuggestion[]>(initialGhosts);
  const [selectedNodeId, setSelectedNodeId] = useState('faq');

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? nodes[0];
  const visibleGhosts = ghosts.filter((ghost) => ghost.parentId === selectedNode.id).slice(0, 6);
  const acceptedNodes = nodes.filter((node) => node.parentId === selectedNode.id && node.createdBy === 'ai');
  const hypothesis = useMemo(() => buildHypothesis(selectedNode, nodes), [nodes, selectedNode]);

  function acceptGhost(ghost: GhostSuggestion, edited = false) {
    const acceptedNode = makeNode(ghost.id.replace('ghost-', 'accepted-'), edited ? `${ghost.label}（編集済み）` : ghost.label, ghost.type, ghost.position, {
      parentId: ghost.parentId,
      description: ghost.reason,
      state: edited ? 'edited' : 'confirmed',
      tone: ghost.tone,
      icon: edited ? '✎' : '✓',
      confidence: 'medium',
    });

    setNodes((current) => [...current, acceptedNode]);
    setGhosts((current) => current.filter((item) => item.id !== ghost.id));
    setSelectedNodeId(acceptedNode.id);
  }

  function dismissGhost(ghostId: string) {
    setGhosts((current) => current.filter((item) => item.id !== ghostId));
  }

  function requestAlternative(ghost: GhostSuggestion) {
    setGhosts((current) =>
      current.map((item) =>
        item.id === ghost.id
          ? {
              ...item,
              label: `${item.label}の別案`,
              reason: `${item.reason} 角度を変えて、最初に確認すべき前提へ絞ります。`,
            }
          : item,
      ),
    );
  }

  return (
    <div className="studio-shell" style={cssVars}>
      <header className="top-bar" aria-label="Top Bar">
        <div className="brand">IdeaMap Studio</div>
        <div className="project-title">AI BtoB SaaS案</div>
        <nav className="mode-tabs" aria-label="モード">
          {modes.map((mode) => (
            <button key={mode} className={mode === '深掘り' ? 'mode-tab active' : 'mode-tab'}>
              {mode}
            </button>
          ))}
        </nav>
        <button className="secondary-action">共有</button>
        <button className="primary-action">出力</button>
      </header>

      <main className="workspace">
        <aside className="slim-nav" aria-label="Slim Nav">
          {navItems.map((item) => (
            <button key={item} className={item === 'マップ' ? 'nav-item active' : 'nav-item'}>
              {item}
            </button>
          ))}
          <button className="nav-item settings">設定</button>
        </aside>

        <section className="canvas" aria-label="Mind-map Canvas">
          <div className="canvas-grid" aria-hidden="true" />
          {nodes.map((node) => (
            <MindMapNode
              key={node.id}
              node={node}
              isRelated={node.id === selectedNode.id || node.parentId === selectedNode.id || selectedNode.parentId === node.id}
              isSelected={node.id === selectedNode.id}
              onSelect={setSelectedNodeId}
            />
          ))}
          {visibleGhosts.map((ghost) => (
            <GhostNode
              key={ghost.id}
              ghost={ghost}
              onAccept={acceptGhost}
              onDismiss={dismissGhost}
              onAlternative={requestAlternative}
            />
          ))}
          <CommandBar selectedNode={selectedNode} acceptedCount={acceptedNodes.length} />
        </section>

        <ThinkingPanel hypothesis={hypothesis} selectedNode={selectedNode} visibleGhosts={visibleGhosts} />
      </main>
    </div>
  );
}

function MindMapNode({
  node,
  isRelated,
  isSelected,
  onSelect,
}: {
  node: IdeaNode;
  isRelated: boolean;
  isSelected: boolean;
  onSelect: (nodeId: string) => void;
}) {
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

function GhostNode({
  ghost,
  onAccept,
  onDismiss,
  onAlternative,
}: {
  ghost: GhostSuggestion;
  onAccept: (ghost: GhostSuggestion, edited?: boolean) => void;
  onDismiss: (ghostId: string) => void;
  onAlternative: (ghost: GhostSuggestion) => void;
}) {
  return (
    <article className={['map-node', 'ghost', ghost.tone ?? 'blue'].join(' ')} style={ghost.position} aria-label={`${ghost.label} AI提案`}>
      <span className="node-title">
        <span className="node-icon">✦</span>
        {ghost.label}
      </span>
      <small>{ghost.reason}</small>
      <div className="ghost-actions">
        <button type="button" onClick={() => onAccept(ghost)}>
          採用
        </button>
        <button type="button" onClick={() => onAccept(ghost, true)}>
          編集して採用
        </button>
        <button type="button" onClick={() => onAlternative(ghost)}>
          別案
        </button>
        <button type="button" onClick={() => onDismiss(ghost.id)}>
          消す
        </button>
      </div>
    </article>
  );
}

function CommandBar({ selectedNode, acceptedCount }: { selectedNode: IdeaNode; acceptedCount: number }) {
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

function ThinkingPanel({
  hypothesis,
  selectedNode,
  visibleGhosts,
}: {
  hypothesis: HypothesisSnapshot;
  selectedNode: IdeaNode;
  visibleGhosts: GhostSuggestion[];
}) {
  return (
    <aside className="thinking-panel" aria-label="Thinking Panel">
      <h1>{selectedNode.label}</h1>
      <span className="status-pill">{selectedNode.state === 'confirmed' ? '採用済み・仮説' : '仮説・未検証'}</span>

      <section className="panel-section">
        <h2>仮説</h2>
        <p>
          {hypothesis.who}では、{hypothesis.problem}。{hypothesis.solution}ことで、
          質問対応工数と新人教育コストを削減できるのではないか。最初の検証として、{hypothesis.validation}。
        </p>
      </section>

      <section className="panel-section">
        <h2>次に考えること</h2>
        <div className="panel-chips">
          {['顧客の切実度', '代替手段', '支払い意欲', '導入障壁'].map((chip) => (
            <button className="chip" key={chip}>
              {chip}
            </button>
          ))}
        </div>
      </section>

      <section className="panel-section">
        <h2>AIからの問い</h2>
        {hypothesis.openQuestions.map((question) => (
          <div className="question" key={question}>
            {question}
          </div>
        ))}
      </section>

      <section className="panel-section">
        <h2>次の一手</h2>
        <button className="next-action">
          <strong>5社ヒアリング案を作る</strong>
          <span>対象、30分質問、成功条件を整理します。候補ノードは採用後にこの仮説へ反映されます。</span>
        </button>
      </section>

      <section className="panel-section">
        <h2>表示中のゴースト</h2>
        <p className="panel-note">{visibleGhosts.length}件。採用するまで正式ノードには入りません。</p>
      </section>
    </aside>
  );
}

function buildHypothesis(selectedNode: IdeaNode, nodes: IdeaNode[]): HypothesisSnapshot {
  const labelsByType = (type: NodeType) =>
    nodes
      .filter((node) => node.type === type && node.state !== 'rejected')
      .flatMap((node) => node.subitems ?? [node.label]);

  const customers = labelsByType('customer');
  const problems = labelsByType('problem');
  const solutions = labelsByType('solution');
  const risks = labelsByType('risk');
  const mvps = labelsByType('mvp');
  const competitors = labelsByType('competitor');

  return {
    who: customers.slice(0, 3).join('や') || '50〜300名規模の企業',
    problem: problems.slice(0, 3).join('、') || `${selectedNode.label}の切実な課題がまだ粗い状態です`,
    solution: `${solutions.slice(0, 3).join('、') || selectedNode.label}を組み合わせる`,
    validation: mvps[0] ?? '5社にヒアリングし、問い合わせ件数・既存運用・支払い意欲を確認する',
    confidence: risks.length > 0 || competitors.length > 0 ? 'medium' : 'low',
    openQuestions: [
      '現場で最も時間を奪っている質問は何ですか？',
      competitors.length > 0 ? `${competitors[0]}で十分だと判断される条件は何ですか？` : '既存のFAQ運用での失敗経験はありますか？',
      risks.length > 0 ? `${risks[0]}を最初にどう検証しますか？` : '導入の決め手になりそうな成果指標は何ですか？',
    ],
  };
}

export default App;
