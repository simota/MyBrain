import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type Map as PrismaMap } from "@prisma/client";
import { getPrismaClient } from "../db/prisma.js";
import {
  toDbMapMode,
  toPersistenceMapDocument,
  type CreateMapRequest,
  type CreateProjectRequest,
  type ImportLocalDraftRequest,
  type SaveMapRequest
} from "../persistenceSchemas.js";
import type { AcceptSuggestionInput, HypothesisInput, ValidationInput } from "../aiProvider.js";
import type { AIHypothesisResponse, AIValidationResponse, IdeaNode } from "../types.js";

export interface ImportLocalDraftResult {
  project_id: string;
  map_id: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface MapSummary {
  id: string;
  project_id: string;
  title: string;
  mode: string;
  selected_node_id: string | null;
  selected_prompt_action_id: string;
  created_at: string;
  updated_at: string;
}

export interface PersistedMapDocument {
  map: MapSummary & {
    viewport_json: Prisma.JsonValue | null;
  };
  nodes: Array<{
    id: string;
    parent_id: string | null;
    label: string;
    type: string;
    state: string;
    description: string;
    position_x: number;
    position_y: number;
    collapsed: boolean;
    confidence: string;
    evidence_level: string;
    created_by: string;
    created_at: string;
    updated_at: string;
  }>;
  edges: Array<{
    id: string;
    source_node_id: string;
    target_node_id: string;
    type: string;
    state: string;
    created_by: string;
  }>;
  suggestions: Array<{
    id: string;
    source_node_id: string | null;
    action: string;
    status: string;
    schema_version: string;
    suggested_nodes_json: Prisma.JsonValue;
    suggested_questions_json: Prisma.JsonValue;
  }>;
  node_comments: Array<{
    id: string;
    node_id: string;
    body: string;
    commenter_label: string | null;
    scope: string | null;
    created_at: string;
    updated_at: string;
  }>;
}

export interface PersistenceService {
  listProjects(externalSubjectId: string): Promise<ProjectSummary[]>;
  createProject(externalSubjectId: string, input: CreateProjectRequest): Promise<ProjectSummary>;
  listMaps(externalSubjectId: string, projectId?: string): Promise<MapSummary[]>;
  createMap(externalSubjectId: string, input: CreateMapRequest): Promise<MapSummary | null>;
  getMap(externalSubjectId: string, mapId: string): Promise<PersistedMapDocument | null>;
  saveMap(externalSubjectId: string, mapId: string, input: SaveMapRequest): Promise<PersistedMapDocument | null>;
  acceptSuggestion(externalSubjectId: string, input: AcceptSuggestionInput): Promise<IdeaNode | null>;
  createHypothesisSnapshot(externalSubjectId: string, input: HypothesisInput, output: AIHypothesisResponse): Promise<boolean>;
  createValidationLogs(externalSubjectId: string, input: ValidationInput, output: AIValidationResponse): Promise<boolean>;
  exportMarkdown(externalSubjectId: string, mapId: string): Promise<string | null>;
  deleteMap(externalSubjectId: string, mapId: string): Promise<boolean>;
  importLocalDraft(externalSubjectId: string, input: ImportLocalDraftRequest): Promise<ImportLocalDraftResult>;
}

export class PrismaPersistenceService implements PersistenceService {
  constructor(private readonly client: PrismaClient) {}

  async listProjects(externalSubjectId: string): Promise<ProjectSummary[]> {
    const projects = await this.client.project.findMany({
      where: {
        deletedAt: null,
        owner: { externalSubjectId, deletedAt: null }
      },
      orderBy: { updatedAt: "desc" }
    });
    return projects.map(projectSummary);
  }

  async createProject(externalSubjectId: string, input: CreateProjectRequest): Promise<ProjectSummary> {
    const user = await this.resolveUser(externalSubjectId);
    const project = await this.client.project.create({
      data: {
        ownerId: user.id,
        title: input.title,
        description: input.description ?? null
      }
    });
    return projectSummary(project);
  }

  async listMaps(externalSubjectId: string, projectId?: string): Promise<MapSummary[]> {
    const maps = await this.client.map.findMany({
      where: {
        deletedAt: null,
        ...(projectId ? { projectId } : {}),
        project: {
          deletedAt: null,
          owner: { externalSubjectId, deletedAt: null }
        }
      },
      orderBy: { updatedAt: "desc" }
    });
    return maps.map(mapSummary);
  }

  async createMap(externalSubjectId: string, input: CreateMapRequest): Promise<MapSummary | null> {
    const project = await this.client.project.findFirst({
      where: {
        id: input.project_id,
        deletedAt: null,
        owner: { externalSubjectId, deletedAt: null }
      }
    });
    if (!project) return null;

    const map = await this.client.map.create({
      data: {
        projectId: project.id,
        title: input.title,
        mode: input.mode ? toDbMapMode(input.mode) : "DIVERGENCE"
      }
    });
    return mapSummary(map);
  }

  async getMap(externalSubjectId: string, mapId: string): Promise<PersistedMapDocument | null> {
    return this.loadOwnedMapDocument(externalSubjectId, mapId);
  }

  async saveMap(externalSubjectId: string, mapId: string, input: SaveMapRequest): Promise<PersistedMapDocument | null> {
    const document = toPersistenceMapDocument(input.draft);
    const nodeIds = new Map(document.nodes.map((node) => [node.localId, randomUUID()]));
    const existing = await this.client.map.findFirst({
      where: {
        id: mapId,
        deletedAt: null,
        project: {
          deletedAt: null,
          owner: { externalSubjectId, deletedAt: null }
        }
      }
    });
    if (!existing) return null;

    await this.client.$transaction(async (tx) => {
      await tx.nodeComment.deleteMany({ where: { node: { mapId } } });
      await tx.aiSuggestion.deleteMany({ where: { mapId } });
      await tx.edge.deleteMany({ where: { mapId } });
      await tx.node.deleteMany({ where: { mapId } });

      await tx.map.update({
        where: { id: mapId },
        data: {
          title: document.title,
          mode: document.mode,
          selectedNodeId: null,
          selectedPromptActionId: document.selectedPromptActionId,
          viewportJson: document.viewportJson === null ? Prisma.JsonNull : document.viewportJson
        }
      });

      await tx.node.createMany({
        data: document.nodes.map((node) => ({
          id: requiredMappedNodeId(nodeIds, node.localId),
          mapId,
          parentId: node.parentLocalId ? nodeIds.get(node.parentLocalId) ?? null : null,
          label: node.label,
          type: node.type,
          state: node.state,
          description: node.description,
          positionX: node.positionX,
          positionY: node.positionY,
          collapsed: node.collapsed,
          confidence: node.confidence,
          evidenceLevel: node.evidenceLevel,
          createdBy: node.createdBy
        }))
      });

      const selectedNodeId = nodeIds.get(document.selectedNodeLocalId);
      if (selectedNodeId) {
        await tx.map.update({
          where: { id: mapId },
          data: { selectedNodeId }
        });
      }

      if (document.edges.length > 0) {
        await tx.edge.createMany({
          data: document.edges.map((edge) => ({
            mapId,
            sourceNodeId: requiredMappedNodeId(nodeIds, edge.sourceNodeLocalId),
            targetNodeId: requiredMappedNodeId(nodeIds, edge.targetNodeLocalId),
            type: edge.type,
            state: edge.state,
            createdBy: edge.createdBy
          }))
        });
      }

      await createSuggestions(tx, mapId, nodeIds, document.suggestions);
      await createComments(tx, nodeIds, document.nodeComments);
    });

    return this.loadOwnedMapDocument(externalSubjectId, mapId);
  }

  async acceptSuggestion(externalSubjectId: string, input: AcceptSuggestionInput): Promise<IdeaNode | null> {
    const map = await this.loadOwnedMap(externalSubjectId, input.map_id);
    if (!map) return null;

    const parentId = input.parent_id && isUuid(input.parent_id) && (await this.nodeBelongsToMap(input.map_id, input.parent_id)) ? input.parent_id : null;

    const node = await this.client.$transaction(async (tx) => {
      const created = await tx.node.create({
        data: {
          mapId: input.map_id,
          parentId,
          label: input.suggestion.label,
          type: upper(input.suggestion.type),
          state: "CONFIRMED",
          positionX: input.position_x,
          positionY: input.position_y,
          confidence: upper(input.suggestion.confidence),
          evidenceLevel: upper(input.suggestion.evidence_level),
          createdBy: "USER"
        }
      });

      if (isUuid(input.suggestion.id)) {
        await tx.aiSuggestion.updateMany({
          where: {
            id: input.suggestion.id,
            mapId: input.map_id
          },
          data: {
            status: "ACCEPTED",
            acceptedNodeId: created.id
          }
        });
      }

      if (parentId) {
        await tx.edge.create({
          data: {
            mapId: input.map_id,
            sourceNodeId: parentId,
            targetNodeId: created.id,
            type: "HIERARCHY",
            state: "CONFIRMED",
            createdBy: "USER"
          }
        });
      }

      return created;
    });

    return ideaNode(node);
  }

  async createHypothesisSnapshot(externalSubjectId: string, input: HypothesisInput, output: AIHypothesisResponse): Promise<boolean> {
    if (!input.map_id) return false;
    if (!(await this.loadOwnedMap(externalSubjectId, input.map_id))) return false;

    const nodeId = input.node_id && (await this.nodeBelongsToMap(input.map_id, input.node_id)) ? input.node_id : null;
    await this.client.hypothesisSnapshot.create({
      data: {
        mapId: input.map_id,
        nodeId,
        who: output.hypothesis.who,
        problem: output.hypothesis.problem,
        solution: output.hypothesis.solution,
        revenue: output.hypothesis.revenue,
        validation: output.hypothesis.validation,
        confidence: upper(output.hypothesis.confidence),
        openQuestionsJson: output.hypothesis.open_questions as Prisma.InputJsonValue
      }
    });
    return true;
  }

  async createValidationLogs(externalSubjectId: string, input: ValidationInput, output: AIValidationResponse): Promise<boolean> {
    if (!input.map_id) return false;
    if (!(await this.loadOwnedMap(externalSubjectId, input.map_id))) return false;

    const nodeId = input.node_id && (await this.nodeBelongsToMap(input.map_id, input.node_id)) ? input.node_id : null;
    await this.client.validationLog.createMany({
      data: output.actions.map((action) => ({
        mapId: input.map_id as string,
        nodeId,
        method: upper(action.method),
        target: action.target,
        question: action.question,
        successSignal: action.success_signal
      }))
    });
    return true;
  }

  async exportMarkdown(externalSubjectId: string, mapId: string): Promise<string | null> {
    const document = await this.loadOwnedMapDocument(externalSubjectId, mapId);
    if (!document) return null;

    const markdown = buildMapMarkdown(document);
    await this.client.export.create({
      data: {
        projectId: document.map.project_id,
        mapId,
        format: "MARKDOWN",
        title: document.map.title,
        metadataJson: {
          node_count: document.nodes.length,
          edge_count: document.edges.length,
          generated_at: new Date().toISOString()
        }
      }
    });
    return markdown;
  }

  async deleteMap(externalSubjectId: string, mapId: string): Promise<boolean> {
    const map = await this.client.map.findFirst({
      where: {
        id: mapId,
        deletedAt: null,
        project: {
          deletedAt: null,
          owner: { externalSubjectId, deletedAt: null }
        }
      },
      select: { id: true }
    });
    if (!map) return false;

    await this.client.$transaction(async (tx) => {
      const deletedAt = new Date();
      await tx.nodeComment.updateMany({ where: { node: { mapId } }, data: { deletedAt } });
      await tx.validationLog.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.hypothesisSnapshot.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.export.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.edge.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.node.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.map.update({
        where: { id: map.id },
        data: { deletedAt }
      });
    });
    return true;
  }

  async importLocalDraft(externalSubjectId: string, input: ImportLocalDraftRequest): Promise<ImportLocalDraftResult> {
    const document = toPersistenceMapDocument(input.draft);
    const nodeIds = new Map(document.nodes.map((node) => [node.localId, randomUUID()]));
    const mapId = randomUUID();

    return this.client.$transaction(async (tx) => {
      const user = await tx.user.upsert({ where: { externalSubjectId }, update: {}, create: { externalSubjectId } });
      const project = await tx.project.create({
        data: {
          ownerId: user.id,
          title: input.projectTitle ?? document.title
        }
      });
      const map = await tx.map.create({
        data: {
          id: mapId,
          projectId: project.id,
          title: document.title,
          mode: document.mode,
          selectedPromptActionId: document.selectedPromptActionId,
          viewportJson: document.viewportJson === null ? Prisma.JsonNull : document.viewportJson
        }
      });

      await tx.node.createMany({
        data: document.nodes.map((node) => ({
          id: nodeIds.get(node.localId) ?? randomUUID(),
          mapId: map.id,
          parentId: node.parentLocalId ? nodeIds.get(node.parentLocalId) ?? null : null,
          label: node.label,
          type: node.type,
          state: node.state,
          description: node.description,
          positionX: node.positionX,
          positionY: node.positionY,
          collapsed: node.collapsed,
          confidence: node.confidence,
          evidenceLevel: node.evidenceLevel,
          createdBy: node.createdBy
        }))
      });

      const selectedNodeId = nodeIds.get(document.selectedNodeLocalId);
      if (selectedNodeId) {
        await tx.map.update({
          where: { id: map.id },
          data: { selectedNodeId }
        });
      }

      if (document.edges.length > 0) {
        await tx.edge.createMany({
          data: document.edges.map((edge) => ({
            mapId: map.id,
            sourceNodeId: requiredMappedNodeId(nodeIds, edge.sourceNodeLocalId),
            targetNodeId: requiredMappedNodeId(nodeIds, edge.targetNodeLocalId),
            type: edge.type,
            state: edge.state,
            createdBy: edge.createdBy
          }))
        });
      }

      await createSuggestions(tx, map.id, nodeIds, document.suggestions);
      await createComments(tx, nodeIds, document.nodeComments);

      return {
        project_id: project.id,
        map_id: map.id
      };
    });
  }

  private async resolveUser(externalSubjectId: string) {
    return this.client.user.upsert({
      where: { externalSubjectId },
      update: {},
      create: { externalSubjectId }
    });
  }

  private async loadOwnedMapDocument(externalSubjectId: string, mapId: string): Promise<PersistedMapDocument | null> {
    const map = await this.client.map.findFirst({
      where: {
        id: mapId,
        deletedAt: null,
        project: {
          deletedAt: null,
          owner: { externalSubjectId, deletedAt: null }
        }
      },
      include: {
        nodes: { where: { deletedAt: null }, orderBy: { createdAt: "asc" } },
        edges: { where: { deletedAt: null }, orderBy: { createdAt: "asc" } },
        aiSuggestions: { orderBy: { createdAt: "asc" } }
      }
    });
    if (!map) return null;

    const comments = await this.client.nodeComment.findMany({
      where: {
        deletedAt: null,
        node: { mapId: map.id }
      },
      orderBy: { createdAt: "asc" }
    });

    return {
      map: {
        ...mapSummary(map),
        viewport_json: map.viewportJson
      },
      nodes: map.nodes.map((node) => ({
        id: node.id,
        parent_id: node.parentId,
        label: node.label,
        type: node.type,
        state: node.state,
        description: node.description,
        position_x: node.positionX,
        position_y: node.positionY,
        collapsed: node.collapsed,
        confidence: node.confidence,
        evidence_level: node.evidenceLevel,
        created_by: node.createdBy,
        created_at: node.createdAt.toISOString(),
        updated_at: node.updatedAt.toISOString()
      })),
      edges: map.edges.map((edge) => ({
        id: edge.id,
        source_node_id: edge.sourceNodeId,
        target_node_id: edge.targetNodeId,
        type: edge.type,
        state: edge.state,
        created_by: edge.createdBy
      })),
      suggestions: map.aiSuggestions.map((suggestion) => ({
        id: suggestion.id,
        source_node_id: suggestion.sourceNodeId,
        action: suggestion.action,
        status: suggestion.status,
        schema_version: suggestion.schemaVersion,
        suggested_nodes_json: suggestion.suggestedNodesJson,
        suggested_questions_json: suggestion.suggestedQuestionsJson
      })),
      node_comments: comments.map((comment) => ({
        id: comment.id,
        node_id: comment.nodeId,
        body: comment.body,
        commenter_label: comment.commenterLabel,
        scope: comment.scope,
        created_at: comment.createdAt.toISOString(),
        updated_at: comment.updatedAt.toISOString()
      }))
    };
  }

  private async loadOwnedMap(externalSubjectId: string, mapId: string) {
    return this.client.map.findFirst({
      where: {
        id: mapId,
        deletedAt: null,
        project: {
          deletedAt: null,
          owner: { externalSubjectId, deletedAt: null }
        }
      }
    });
  }

  private async nodeBelongsToMap(mapId: string, nodeId: string) {
    const node = await this.client.node.findFirst({
      where: {
        id: nodeId,
        mapId,
        deletedAt: null
      },
      select: { id: true }
    });
    return node !== null;
  }
}

export function createPrismaPersistenceService(): PersistenceService {
  return new PrismaPersistenceService(getPrismaClient());
}

function requiredMappedNodeId(nodeIds: Map<string, string>, localId: string): string {
  const id = nodeIds.get(localId);
  if (!id) {
    throw new Error(`Missing imported node mapping for ${localId}.`);
  }
  return id;
}

function projectSummary(project: { id: string; title: string; description: string | null; createdAt: Date; updatedAt: Date }): ProjectSummary {
  return {
    id: project.id,
    title: project.title,
    description: project.description,
    created_at: project.createdAt.toISOString(),
    updated_at: project.updatedAt.toISOString()
  };
}

function mapSummary(map: PrismaMap): MapSummary {
  return {
    id: map.id,
    project_id: map.projectId,
    title: map.title,
    mode: map.mode,
    selected_node_id: map.selectedNodeId,
    selected_prompt_action_id: map.selectedPromptActionId,
    created_at: map.createdAt.toISOString(),
    updated_at: map.updatedAt.toISOString()
  };
}

function ideaNode(node: {
  id: string;
  mapId: string;
  parentId: string | null;
  label: string;
  type: string;
  state: string;
  description: string;
  positionX: number;
  positionY: number;
  collapsed: boolean;
  confidence: string;
  evidenceLevel: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}): IdeaNode {
  return {
    id: node.id,
    map_id: node.mapId,
    parent_id: node.parentId,
    label: node.label,
    type: lower(node.type) as IdeaNode["type"],
    state: lower(node.state) as IdeaNode["state"],
    description: node.description,
    position_x: node.positionX,
    position_y: node.positionY,
    collapsed: node.collapsed,
    confidence: lower(node.confidence) as IdeaNode["confidence"],
    evidence_level: lower(node.evidenceLevel) as IdeaNode["evidence_level"],
    created_by: lower(node.createdBy) as IdeaNode["created_by"],
    created_at: node.createdAt.toISOString(),
    updated_at: node.updatedAt.toISOString()
  };
}

function buildMapMarkdown(document: PersistedMapDocument): string {
  return [
    `# ${document.map.title}`,
    "",
    "## Map",
    `Map: ${document.map.id}`,
    "",
    "## Nodes",
    ...document.nodes.map((node) => `- ${node.label} (${node.type.toLowerCase()})${node.description ? `: ${node.description}` : ""}`),
    "",
    "## Next Actions",
    document.suggestions.length > 0
      ? "- Review remaining AI suggestions and accept the strongest next branch."
      : "- Generate or accept map nodes before producing a full report."
  ].join("\n");
}

function lower(value: string): string {
  return value.toLowerCase();
}

function upper<T extends string>(value: T): Uppercase<T> {
  return value.toUpperCase() as Uppercase<T>;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

type TransactionClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
type PersistenceMapDocumentDraft = ReturnType<typeof toPersistenceMapDocument>;

async function createSuggestions(
  tx: TransactionClient,
  mapId: string,
  nodeIds: Map<string, string>,
  suggestions: PersistenceMapDocumentDraft["suggestions"]
) {
  if (suggestions.length === 0) return;
  await tx.aiSuggestion.createMany({
    data: suggestions.map((suggestion) => ({
      mapId,
      sourceNodeId: nodeIds.get(suggestion.sourceNodeLocalId) ?? null,
      action: suggestion.action,
      schemaVersion: suggestion.schemaVersion,
      suggestedNodesJson: suggestion.suggestedNodesJson as Prisma.InputJsonValue,
      suggestedQuestionsJson: suggestion.suggestedQuestionsJson as Prisma.InputJsonValue,
      status: suggestion.status
    }))
  });
}

async function createComments(
  tx: TransactionClient,
  nodeIds: Map<string, string>,
  comments: PersistenceMapDocumentDraft["nodeComments"]
) {
  if (comments.length === 0) return;
  await tx.nodeComment.createMany({
    data: comments.map((comment) => ({
      nodeId: requiredMappedNodeId(nodeIds, comment.nodeLocalId),
      body: comment.body,
      commenterLabel: comment.commenterLabel,
      scope: comment.scope,
      createdBy: "USER"
    }))
  });
}
