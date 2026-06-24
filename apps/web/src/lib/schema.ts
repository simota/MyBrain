import type { Confidence, EvidenceLevel, GhostSuggestion, NodePosition, NodeTone, NodeType } from '../domain/types';
import { MAX_VISIBLE_GHOSTS } from '../data/constants';

type AiV1Candidate = {
  id: string;
  label: string;
  type?: Exclude<NodeType, 'root'>;
  state: 'suggestion';
  reason: string;
  initialMarkdown: string;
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

function toTone(candidate: Pick<AiV1Candidate, 'type' | 'initialMarkdown'>): NodeTone {
  const type = candidate.type;
  if (type === 'risk') return 'danger';
  if (type === 'mvp' || type === 'solution') return 'purple';
  if (type === 'competitor') return 'amber';
  if (/検証|MVP|確認|ヒアリング/.test(candidate.initialMarkdown)) return 'purple';
  if (/根拠|競合|代替|比較/.test(candidate.initialMarkdown)) return 'amber';
  return 'blue';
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
  const initialMarkdown = typeof value.initial_markdown === 'string' ? value.initial_markdown.trim() : typeof value.initialMarkdown === 'string' ? value.initialMarkdown.trim() : '';
  const legacyType = value.type as AiV1Candidate['type'] | undefined;
  if (!initialMarkdown) return null;

  return {
    id: value.id,
    label: value.label,
    ...(legacyType ? { type: legacyType } : {}),
    state: 'suggestion',
    reason: value.reason,
    initialMarkdown,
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
      initialMarkdown: candidate.initialMarkdown,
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
