export type DisplayFilterId = 'parents' | 'children' | 'all';

export interface DisplayFilter {
  id: DisplayFilterId;
  label: string;
  description: string;
}

export const displayFilters: DisplayFilter[] = [
  { id: 'parents', label: '1階層', description: 'テーマと主要な枝だけを表示' },
  { id: 'children', label: '2階層', description: '主要な枝とその直下まで表示' },
  { id: 'all', label: 'すべて', description: 'すべての階層を表示' },
];

// Deepest level each filter draws; the theme is level 0.
export const displayFilterMaxDepth: Record<DisplayFilterId, number> = { parents: 1, children: 2, all: Infinity };

// Left rail items. `id` is a stable key for wiring/active state; `label` is the visible glyph/text.
// `add` is a momentary action (it acts and keeps the map view active); `map`/`search`/`memo`/
// `settings` toggle the canvas view or a side drawer.
export type NavItemId = 'add' | 'map' | 'memo' | 'search';

export interface NavItem {
  id: NavItemId;
  label: string;
  hint: string;
}

export const navItems: NavItem[] = [
  { id: 'add', label: '追加', hint: '選択ノードに子を追加' },
  { id: 'map', label: 'マップ', hint: 'マップだけを表示' },
  { id: 'search', label: '一覧', hint: 'アウトラインと検索' },
  { id: 'memo', label: 'メモ', hint: '選択ノードのメモ' },
];

export type PromptActionId =
  | 'customer_profile'
  | 'problem_frame'
  | 'solution_generation'
  | 'revenue_model'
  | 'competitor_scan'
  | 'mvp_slice'
  | 'pricing_angle';

export interface PromptAction {
  id: PromptActionId;
  label: string;
  command: string;
}

export const promptActions: PromptAction[] = [
  { id: 'customer_profile', label: '顧客を具体化', command: '顧客像を具体化して' },
  { id: 'problem_frame', label: '課題を深掘り', command: '切実な課題を深掘りして' },
  { id: 'solution_generation', label: '解決策を出す', command: '解決策の候補を出して' },
  { id: 'revenue_model', label: '収益モデル', command: '収益モデルを具体化して' },
  { id: 'competitor_scan', label: '競合を洗い出す', command: '代替手段と競合を洗い出して' },
  { id: 'mvp_slice', label: 'MVPを小さくする', command: '最小MVPに絞って' },
  { id: 'pricing_angle', label: '高単価化する', command: '高単価BtoBに寄せて' },
];
