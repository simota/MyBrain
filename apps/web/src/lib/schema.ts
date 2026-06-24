import type { Confidence, EvidenceLevel, GhostSuggestion, NodePosition, NodeTone, NodeType, RichBlock } from '../domain/types';
import { MAX_VISIBLE_GHOSTS } from '../data/constants';
import { initialBlocksFromLegacyType } from '../domain/nodeContent';

type AiV1Candidate = {
  id: string;
  label: string;
  type?: Exclude<NodeType, 'root'>;
  state: 'suggestion';
  reason: string;
  initialBlocks: RichBlock[];
  confidence: Confidence;
  evidence_level: EvidenceLevel;
  created_by: 'ai';
};

type AiV1SuggestionsResponse = {
  schema_version: 'ai.v1';
  candidates: AiV1Candidate[];
  questions: string[];
};

const nodeTypes: ReadonlySet<string> = new Set(['idea', 'customer', 'problem', 'solution', 'revenue', 'competitor', 'risk', 'mvp', 'learning']);
const confidences: ReadonlySet<string> = new Set(['unknown', 'low', 'medium', 'high']);
const evidenceLevels: ReadonlySet<string> = new Set(['none', 'assumption', 'interview', 'landing_page', 'paid_commitment']);
const richBlockTypes: ReadonlySet<string> = new Set(['paragraph', 'heading', 'bullet_list', 'checklist', 'simple_table', 'hypothesis', 'evidence', 'validation_action']);
const ghostSlots: NodePosition[] = [
  { left: '12%', top: '36%' },
  { left: '22%', top: '46%' },
  { right: '7%', top: '36%' },
  { right: '16%', top: '46%' },
  { left: '35%', top: '58%' },
  { right: '28%', top: '58%' },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function toTone(candidate: Pick<AiV1Candidate, 'type' | 'initialBlocks'>): NodeTone {
  const type = candidate.type;
  if (type === 'risk') return 'danger';
  if (type === 'mvp' || type === 'solution') return 'purple';
  if (type === 'competitor') return 'amber';
  if (candidate.initialBlocks.some((block) => block.type === 'validation_action')) return 'purple';
  if (candidate.initialBlocks.some((block) => block.type === 'evidence')) return 'amber';
  return 'blue';
}

function parseTextBlock(value: Record<string, unknown>, id: string): RichBlock | null {
  if (typeof value.type !== 'string' || !richBlockTypes.has(value.type)) return null;
  if (value.type === 'bullet_list' || value.type === 'checklist') {
    const items = Array.isArray(value.items)
      ? value.items.flatMap((item, index) => {
        if (isRecord(item) && isNonEmptyString(item.text, 300)) {
          return [{ id: typeof item.id === 'string' ? item.id : `${id}-item-${index + 1}`, text: item.text.trim(), checked: item.checked === true }];
        }
        if (typeof item === 'string' && item.trim()) {
          return [{ id: `${id}-item-${index + 1}`, text: item.trim(), checked: false }];
        }
        return [];
      })
      : [];
    return { id, type: value.type, items };
  }
  if (value.type === 'simple_table') {
    const rows = Array.isArray(value.rows)
      ? value.rows.flatMap((row) => Array.isArray(row) ? [row.map((cell) => String(cell ?? '').slice(0, 120))] : [])
      : [];
    return { id, type: 'simple_table', rows };
  }
  if (!isNonEmptyString(value.text, 500)) return null;
  return { id, type: value.type, text: value.text.trim() } as RichBlock;
}

function parseInitialBlocks(value: unknown): RichBlock[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index): RichBlock[] => {
    if (!isRecord(item)) return [];
    const id = typeof item.id === 'string' && item.id.trim() ? item.id : `ai-block-${index + 1}`;
    const block = parseTextBlock(item, id);
    return block ? [block] : [];
  });
}

function parseCandidate(value: unknown): AiV1Candidate | null {
  if (!isRecord(value)) return null;
  if (!isNonEmptyString(value.id, 500)) return null;
  if (!isNonEmptyString(value.label, 120)) return null;
  if (!isNonEmptyString(value.reason, 500)) return null;
  if (value.type !== undefined && (typeof value.type !== 'string' || !nodeTypes.has(value.type))) return null;
  if (value.state !== 'suggestion' || value.created_by !== 'ai') return null;
  if (typeof value.confidence !== 'string' || !confidences.has(value.confidence)) return null;
  if (typeof value.evidence_level !== 'string' || !evidenceLevels.has(value.evidence_level)) return null;
  const initialBlocks = parseInitialBlocks(value.initial_blocks ?? value.initialBlocks);
  const legacyType = value.type as AiV1Candidate['type'] | undefined;
  const resolvedBlocks = initialBlocks.length > 0
    ? initialBlocks
    : initialBlocksFromLegacyType({ idPrefix: `ghost-${value.id}`, type: legacyType, label: value.label, reason: value.reason });
  if (resolvedBlocks.length === 0) return null;

  return {
    id: value.id,
    label: value.label,
    ...(legacyType ? { type: legacyType } : {}),
    state: 'suggestion',
    reason: value.reason,
    initialBlocks: resolvedBlocks,
    confidence: value.confidence as Confidence,
    evidence_level: value.evidence_level as EvidenceLevel,
    created_by: 'ai',
  };
}

export function parseAiV1SuggestionsResponse(output: unknown, parentId: string): GhostSuggestion[] {
  if (!isAiV1SuggestionsResponse(output)) {
    return [];
  }

  return output.candidates
    .map(parseCandidate)
    .filter((candidate): candidate is AiV1Candidate => candidate !== null)
    .map((candidate, index) => ({
      id: `ghost-${candidate.id}`,
      label: candidate.label,
      ...(candidate.type ? { type: candidate.type } : {}),
      reason: candidate.reason,
      initialBlocks: candidate.initialBlocks,
      position: ghostSlots[index] ?? ghostSlots[0],
      parentId,
      tone: toTone(candidate),
    }));
}

export function isAiV1SuggestionsResponse(output: unknown): output is AiV1SuggestionsResponse {
  if (!isRecord(output) || output.schema_version !== 'ai.v1' || !Array.isArray(output.candidates) || !Array.isArray(output.questions)) {
    return false;
  }
  if (output.candidates.length > MAX_VISIBLE_GHOSTS || output.questions.length > MAX_VISIBLE_GHOSTS) {
    return false;
  }

  return output.candidates.every((candidate) => parseCandidate(candidate) !== null) && output.questions.every((question) => typeof question === 'string');
}
