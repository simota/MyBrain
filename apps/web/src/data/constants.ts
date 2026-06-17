export const MAX_VISIBLE_GHOSTS = 6;

export const modes = ['発散', '深掘り', '評価', '検証'];
export const navItems = ['＋', 'マップ', 'アイデア', 'メモ', '検索'];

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
