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
  { id: 'search', label: '検索', hint: 'アウトラインと検索' },
  { id: 'memo', label: 'メモ', hint: '選択ノードのメモ' },
];

// `selectedPromptActionId` is a stored draft field kept for compatibility with saved maps, the server
// (`PROMPT_ACTIONS` in apps/server-rs/src/models.rs) and iOS. No screen reads it since the in-app AI
// prompts were removed; it is validated and carried through unchanged.
export const promptActionIds = [
  'customer_profile',
  'problem_frame',
  'solution_generation',
  'revenue_model',
  'competitor_scan',
  'mvp_slice',
  'pricing_angle',
] as const;

export type PromptActionId = (typeof promptActionIds)[number];

/** The value for new maps, as on the server (`DEFAULT_PROMPT_ACTION`). */
export const DEFAULT_PROMPT_ACTION_ID: PromptActionId = 'customer_profile';

/** Title shown for a map whose theme is empty. */
export const UNTITLED_CANVAS_TITLE = '無題のキャンバス';
