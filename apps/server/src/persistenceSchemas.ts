import { z } from "zod";

const nodeTypeValues = [
  "root",
  "idea",
  "customer",
  "problem",
  "solution",
  "revenue",
  "competitor",
  "risk",
  "mvp",
  "learning"
] as const;

const confirmedNodeStateValues = [
  "confirmed",
  "edited",
  "hypothesis",
  "validating",
  "learned",
  "rejected",
  "focused"
] as const;

const suggestionNodeTypeValues = [
  "idea",
  "customer",
  "problem",
  "solution",
  "revenue",
  "competitor",
  "risk",
  "mvp",
  "learning"
] as const;

const modeValues = ["発散", "深掘り", "評価", "検証"] as const;
const confidenceValues = ["unknown", "low", "medium", "high"] as const;
const evidenceLevelValues = ["none", "assumption", "interview", "landing_page", "paid_commitment"] as const;
const createdByValues = ["user", "ai"] as const;

export const PersistedResourceIdSchema = z.string().trim().uuid();

const cssCoordinateSchema = z.union([z.string().trim().min(1).max(32), z.number().finite()]);
const safeRichTextSchema = z.string().max(5000).refine((value) => !/<\s*(script|iframe|embed|object)\b/i.test(value) && !/\son[a-z]+\s*=/i.test(value), {
  message: "Unsafe HTML is not allowed in rich content."
});

const RichListItemSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    text: safeRichTextSchema,
    checked: z.boolean().optional()
  })
  .strict();

const RichAssetSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    type: z.literal("image"),
    objectKey: z.string().trim().min(1).max(500),
    displayUrl: z.string().trim().min(1).max(1000),
    mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    size: z.number().int().nonnegative().max(5 * 1024 * 1024),
    displayName: z.string().trim().min(1).max(255),
    createdAt: z.string().trim().min(1).max(120)
  })
  .strict();

const RichBlockSchema = z.discriminatedUnion("type", [
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("paragraph"), text: safeRichTextSchema }).strict(),
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("heading"), text: safeRichTextSchema.max(240) }).strict(),
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("hypothesis"), text: safeRichTextSchema }).strict(),
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("evidence"), text: safeRichTextSchema }).strict(),
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("validation_action"), text: safeRichTextSchema }).strict(),
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("bullet_list"), items: z.array(RichListItemSchema).max(50) }).strict(),
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("checklist"), items: z.array(RichListItemSchema).max(50) }).strict(),
  z.object({ id: z.string().trim().min(1).max(120), type: z.literal("simple_table"), rows: z.array(z.array(safeRichTextSchema.max(500)).max(12)).max(10) }).strict(),
  z.object({
    id: z.string().trim().min(1).max(120),
    type: z.literal("image"),
    assetId: z.string().trim().min(1).max(120),
    altText: safeRichTextSchema.max(500),
    displayName: z.string().trim().min(1).max(255)
  }).strict(),
  z.object({
    id: z.string().trim().min(1).max(120),
    type: z.literal("link_quote"),
    url: z.string().trim().max(1000),
    quote: safeRichTextSchema,
    note: safeRichTextSchema.optional()
  }).strict()
]);

const NodeRichContentSchema = z
  .object({
    blocks: z.array(RichBlockSchema).max(80),
    assets: z.array(RichAssetSchema).max(20),
    updatedAt: z.string().trim().min(1).max(120)
  })
  .strict()
  .superRefine((content, ctx) => {
    const assetIds = new Set(content.assets.map((asset) => asset.id));
    for (const block of content.blocks) {
      if (block.type === "image" && !assetIds.has(block.assetId)) {
        ctx.addIssue({ code: "custom", path: ["blocks"], message: `Image block references missing asset: ${block.assetId}` });
      }
    }
  });

export const LocalNodePositionSchema = z
  .object({
    left: cssCoordinateSchema.optional(),
    right: cssCoordinateSchema.optional(),
    top: cssCoordinateSchema.optional(),
    bottom: cssCoordinateSchema.optional()
  })
  .strict();

export const LocalNodeSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(120),
    type: z.enum(nodeTypeValues).optional(),
    state: z.enum(confirmedNodeStateValues),
    description: z.string().max(1000).optional(),
    position: LocalNodePositionSchema,
    parentId: z.string().trim().min(1).max(120).optional(),
    createdBy: z.enum(createdByValues),
    confidence: z.enum(confidenceValues).optional(),
    evidenceLevel: z.enum(evidenceLevelValues).optional(),
    tone: z.string().trim().max(40).optional(),
    icon: z.string().trim().max(80).optional(),
    subitems: z.array(z.string().trim().max(160)).max(20).optional(),
    richContent: NodeRichContentSchema.optional()
  })
  .strict();

export const LocalConnectionSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    sourceNodeId: z.string().trim().min(1).max(120),
    targetNodeId: z.string().trim().min(1).max(120),
    kind: z.literal("custom")
  })
  .strict();

export const LocalGhostSuggestionSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(120),
    type: z.enum(suggestionNodeTypeValues).optional(),
    reason: z.string().trim().min(1).max(500),
    initialBlocks: z.array(RichBlockSchema).max(20).optional(),
    position: LocalNodePositionSchema,
    parentId: z.string().trim().min(1).max(120),
    tone: z.string().trim().max(40).optional()
  })
  .strict();

export const LocalNodeCommentSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    nodeId: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(2000),
    commenterLabel: z.string().trim().min(1).max(120),
    createdAtLabel: z.string().trim().min(1).max(120),
    scope: z.string().trim().min(1).max(80)
  })
  .strict();

export const LocalIdeaMapDraftSchema = z
  .object({
    version: z.literal(1),
    hasStarted: z.boolean(),
    theme: z.string().trim().min(1).max(200),
    mode: z.enum(modeValues),
    nodes: z.array(LocalNodeSchema).min(1).max(200),
    connections: z.array(LocalConnectionSchema).max(400),
    ghosts: z.array(LocalGhostSuggestionSchema).max(200),
    nodeComments: z.array(LocalNodeCommentSchema).max(400),
    selectedNodeId: z.string().trim().min(1).max(120),
    selectedPromptActionId: z.string().trim().min(1).max(120)
  })
  .strict()
  .superRefine((draft, ctx) => {
    const nodeIds = new Set<string>();
    for (const node of draft.nodes) {
      if (nodeIds.has(node.id)) {
        ctx.addIssue({ code: "custom", path: ["nodes"], message: `Duplicate node id: ${node.id}` });
      }
      nodeIds.add(node.id);
    }

    if (!nodeIds.has(draft.selectedNodeId)) {
      ctx.addIssue({ code: "custom", path: ["selectedNodeId"], message: "Selected node must exist in nodes." });
    }

    for (const node of draft.nodes) {
      if (node.parentId && !nodeIds.has(node.parentId)) {
        ctx.addIssue({ code: "custom", path: ["nodes"], message: `Node parent does not exist: ${node.parentId}` });
      }
    }

    for (const connection of draft.connections) {
      if (!nodeIds.has(connection.sourceNodeId) || !nodeIds.has(connection.targetNodeId)) {
        ctx.addIssue({ code: "custom", path: ["connections"], message: `Connection references a missing node: ${connection.id}` });
      }
    }

    for (const ghost of draft.ghosts) {
      if (!nodeIds.has(ghost.parentId)) {
        ctx.addIssue({ code: "custom", path: ["ghosts"], message: `Ghost parent does not exist: ${ghost.id}` });
      }
    }

    for (const comment of draft.nodeComments) {
      if (!nodeIds.has(comment.nodeId)) {
        ctx.addIssue({ code: "custom", path: ["nodeComments"], message: `Comment node does not exist: ${comment.id}` });
      }
    }
  });

export const ImportLocalDraftRequestSchema = z
  .object({
    draft: LocalIdeaMapDraftSchema,
    projectTitle: z.string().trim().min(1).max(200).optional(),
    import_id: z.string().trim().min(1).max(160).optional()
  })
  .strict();

export const CreateProjectRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000).optional()
  })
  .strict();

export const CreateMapRequestSchema = z
  .object({
    project_id: PersistedResourceIdSchema,
    title: z.string().trim().min(1).max(200),
    mode: z.enum(modeValues).optional()
  })
  .strict();

export const SaveMapRequestSchema = z
  .object({
    draft: LocalIdeaMapDraftSchema,
    expected_revision: z.number().int().positive().optional()
  })
  .strict();

export type LocalIdeaMapDraft = z.infer<typeof LocalIdeaMapDraftSchema>;
export type ImportLocalDraftRequest = z.infer<typeof ImportLocalDraftRequestSchema>;
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;
export type CreateMapRequest = z.infer<typeof CreateMapRequestSchema>;
export type SaveMapRequest = z.infer<typeof SaveMapRequestSchema>;
export type DbMapMode = "DIVERGENCE" | "DEEP_DIVE" | "EVALUATION" | "VALIDATION";

export interface PersistenceNodeDraft {
  localId: string;
  parentLocalId: string | null;
  label: string;
  type: Uppercase<NonNullable<LocalIdeaMapDraft["nodes"][number]["type"]>>;
  state: Uppercase<LocalIdeaMapDraft["nodes"][number]["state"]>;
  description: string;
  positionX: number;
  positionY: number;
  collapsed: boolean;
  confidence: Uppercase<NonNullable<LocalIdeaMapDraft["nodes"][number]["confidence"]>>;
  evidenceLevel: Uppercase<NonNullable<LocalIdeaMapDraft["nodes"][number]["evidenceLevel"]>>;
  createdBy: Uppercase<LocalIdeaMapDraft["nodes"][number]["createdBy"]>;
  richContentJson: LocalIdeaMapDraft["nodes"][number]["richContent"] | null;
}

export interface PersistenceMapDocumentDraft {
  title: string;
  mode: DbMapMode;
  selectedNodeLocalId: string;
  selectedPromptActionId: string;
  viewportJson: null;
  nodes: PersistenceNodeDraft[];
  edges: Array<{
    localId: string;
    sourceNodeLocalId: string;
    targetNodeLocalId: string;
    type: "RELATION";
    state: "CONFIRMED";
    createdBy: "USER";
  }>;
  suggestions: Array<{
    localId: string;
    sourceNodeLocalId: string;
    action: "local_draft_import";
    schemaVersion: "local.v1";
    suggestedNodesJson: Array<{
      id: string;
      label: string;
      type?: LocalIdeaMapDraft["ghosts"][number]["type"];
      reason: string;
      initialBlocks?: LocalIdeaMapDraft["ghosts"][number]["initialBlocks"];
      position: LocalIdeaMapDraft["ghosts"][number]["position"];
    }>;
    suggestedQuestionsJson: string[];
    status: "SHOWN";
  }>;
  nodeComments: Array<{
    localId: string;
    nodeLocalId: string;
    body: string;
    commenterLabel: string;
    scope: string;
  }>;
}

const modeToDbMode: Record<LocalIdeaMapDraft["mode"], DbMapMode> = {
  発散: "DIVERGENCE",
  深掘り: "DEEP_DIVE",
  評価: "EVALUATION",
  検証: "VALIDATION"
};

export function toDbMapMode(mode: LocalIdeaMapDraft["mode"]): DbMapMode {
  return modeToDbMode[mode];
}

function coordinateValue(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  if (typeof value === "number") return value;
  const trimmed = value.trim();
  const percent = trimmed.endsWith("%") ? trimmed.slice(0, -1) : trimmed;
  const parsed = Number.parseFloat(percent);
  return Number.isFinite(parsed) ? parsed : null;
}

function toAxisCoordinate(position: z.infer<typeof LocalNodePositionSchema>, start: "left" | "top", end: "right" | "bottom"): number {
  const startValue = coordinateValue(position[start]);
  if (startValue !== null) return startValue;
  const endValue = coordinateValue(position[end]);
  if (endValue !== null) return 100 - endValue;
  return 0;
}

export function toPersistenceMapDocument(draft: LocalIdeaMapDraft): PersistenceMapDocumentDraft {
  return {
    title: draft.theme.trim(),
    mode: modeToDbMode[draft.mode],
    selectedNodeLocalId: draft.selectedNodeId,
    selectedPromptActionId: draft.selectedPromptActionId,
    viewportJson: null,
    nodes: draft.nodes.map((node) => ({
      localId: node.id,
      parentLocalId: node.parentId ?? null,
      label: node.label,
      type: (node.type ?? (node.parentId ? "idea" : "root")).toUpperCase() as PersistenceNodeDraft["type"],
      state: node.state.toUpperCase() as PersistenceNodeDraft["state"],
      description: node.description ?? "",
      positionX: toAxisCoordinate(node.position, "left", "right"),
      positionY: toAxisCoordinate(node.position, "top", "bottom"),
      collapsed: false,
      confidence: (node.confidence ?? "unknown").toUpperCase() as PersistenceNodeDraft["confidence"],
      evidenceLevel: (node.evidenceLevel ?? "assumption").toUpperCase() as PersistenceNodeDraft["evidenceLevel"],
      createdBy: node.createdBy.toUpperCase() as PersistenceNodeDraft["createdBy"],
      richContentJson: node.richContent ?? null
    })),
    edges: draft.connections.map((connection) => ({
      localId: connection.id,
      sourceNodeLocalId: connection.sourceNodeId,
      targetNodeLocalId: connection.targetNodeId,
      type: "RELATION",
      state: "CONFIRMED",
      createdBy: "USER"
    })),
    suggestions: draft.ghosts.map((ghost) => ({
      localId: ghost.id,
      sourceNodeLocalId: ghost.parentId,
      action: "local_draft_import",
      schemaVersion: "local.v1",
      suggestedNodesJson: [
        {
          id: ghost.id,
          label: ghost.label,
          ...(ghost.type ? { type: ghost.type } : {}),
          reason: ghost.reason,
          ...(ghost.initialBlocks ? { initialBlocks: ghost.initialBlocks } : {}),
          position: ghost.position
        }
      ],
      suggestedQuestionsJson: [],
      status: "SHOWN"
    })),
    nodeComments: draft.nodeComments.map((comment) => ({
      localId: comment.id,
      nodeLocalId: comment.nodeId,
      body: comment.body,
      commenterLabel: comment.commenterLabel,
      scope: comment.scope
    }))
  };
}
