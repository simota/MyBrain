import type { Mode } from '../domain/types';

export const MAX_VISIBLE_GHOSTS = 6;

export const modes: Mode[] = ['発散', '深掘り', '評価', '検証'];

export type DisplayFilterId = 'parents' | 'children' | 'all' | 'details';

export interface DisplayFilter {
  id: DisplayFilterId;
  label: string;
  description: string;
}

export const displayFilters: DisplayFilter[] = [
  { id: 'parents', label: '主要仮説のみ', description: '中心テーマと主要な仮説ノードだけを表示' },
  { id: 'children', label: '検証枝まで', description: '主要仮説と直下の検証枝まで表示' },
  { id: 'all', label: '正式ノードすべて', description: '正式ノードをラベル中心で表示' },
  { id: 'details', label: '仮説詳細まで', description: '正式ノードと仮説の詳細情報を表示' },
];

// Left rail items. `id` is a stable key for wiring/active state; `label` is the visible glyph/text.
// `add` and `idea` are momentary actions (they act and keep the map view active); `map`/`search`/
// `memo`/`settings` toggle the canvas view or a side drawer.
export type NavItemId = 'add' | 'map' | 'idea' | 'memo' | 'search';

export interface NavItem {
  id: NavItemId;
  label: string;
  hint: string;
}

export const navItems: NavItem[] = [
  { id: 'add', label: '＋', hint: '正式ノードを追加' },
  { id: 'map', label: 'キャンバス', hint: 'AI思考キャンバス' },
  { id: 'idea', label: '次へ', hint: '次の事業仮説へ移動' },
  { id: 'memo', label: 'メモ', hint: '選択仮説のメモ' },
  { id: 'search', label: '検索', hint: '事業仮説を検索' },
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

export const baseSuggestionChips = promptActions.map((action) => action.label);

// Switching mode pre-selects a sensible default perspective so the AI request matches the mode's
// intent, but the user can still override it afterwards via the command bar chips (not forced).
// Mapped onto the existing PromptActionId value range:
// 発散→候補を広げる, 深掘り→課題を掘る, 評価→比較・代替手段で評価, 検証→最小MVPで検証。
export const modeToDefaultAction: Record<Mode, PromptActionId> = {
  発散: 'solution_generation',
  深掘り: 'problem_frame',
  評価: 'competitor_scan',
  検証: 'mvp_slice',
};
