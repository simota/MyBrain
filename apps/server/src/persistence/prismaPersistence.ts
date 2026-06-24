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
import type {
  DeleteAccountDataRequest,
  ManualHypothesisSnapshotRequest,
  ManualValidationLogRequest,
  PurgeDeletedMapsRequest,
  PurgeDeletedProjectsRequest
} from "../schemas.js";

export interface ImportLocalDraftResult {
  project_id: string;
  map_id: string;
  revision: number;
}

export interface ProjectSummary {
  id: string;
  title: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export type MapListScope = "active" | "deleted" | "all";

export interface MapSummary {
  id: string;
  project_id: string;
  title: string;
  mode: string;
  selected_node_id: string | null;
  selected_prompt_action_id: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

export type SaveMapResult =
  | { status: "ok"; document: PersistedMapDocument }
  | { status: "conflict"; document: PersistedMapDocument | null }
  | { status: "not_found" };

export interface ExportSummary {
  id: string;
  map_id: string;
  format: string;
  title: string;
  metadata_json: Prisma.JsonValue;
  created_at: string;
}

export interface PurgeDeletedMapsResult {
  purged_maps: number;
}

export interface PurgeDeletedProjectsResult {
  purged_projects: number;
}

export interface DeleteAccountDataResult {
  deleted: true;
}

export interface ValidationLogSummary {
  id: string;
  map_id: string;
  node_id: string | null;
  node_local_id: string | null;
  method: string;
  target: string;
  question: string;
  success_signal: string;
  result_summary: string | null;
  next_decision: string | null;
  created_at: string;
}

export interface HypothesisSnapshotSummary {
  id: string;
  map_id: string;
  node_id: string | null;
  node_local_id: string | null;
  who: string;
  problem: string;
  solution: string;
  revenue: string;
  validation: string;
  confidence: string;
  open_questions_json: Prisma.JsonValue;
  created_at: string;
}

export interface PersistedMapDocument {
  map: MapSummary & {
    viewport_json: Prisma.JsonValue | null;
  };
  nodes: Array<{
    id: string;
    local_id: string | null;
    parent_id: string | null;
    label: string;
    type: string;
    state: string;
    description: string;
    rich_content_json: Prisma.JsonValue | null;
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
    local_id: string | null;
    source_node_id: string;
    target_node_id: string;
    type: string;
    state: string;
    created_by: string;
  }>;
  suggestions: Array<{
    id: string;
    local_id: string | null;
    source_node_id: string | null;
    action: string;
    status: string;
    schema_version: string;
    suggested_nodes_json: Prisma.JsonValue;
    suggested_questions_json: Prisma.JsonValue;
  }>;
  node_comments: Array<{
    id: string;
    local_id: string | null;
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
  listMaps(externalSubjectId: string, projectId?: string, scope?: MapListScope): Promise<MapSummary[]>;
  createMap(externalSubjectId: string, input: CreateMapRequest): Promise<MapSummary | null>;
  getMap(externalSubjectId: string, mapId: string): Promise<PersistedMapDocument | null>;
  saveMap(externalSubjectId: string, mapId: string, input: SaveMapRequest): Promise<SaveMapResult>;
  acceptSuggestion(externalSubjectId: string, input: AcceptSuggestionInput): Promise<IdeaNode | null>;
  createHypothesisSnapshot(externalSubjectId: string, input: HypothesisInput, output: AIHypothesisResponse): Promise<boolean>;
  createManualHypothesisSnapshot(externalSubjectId: string, mapId: string, input: ManualHypothesisSnapshotRequest): Promise<boolean>;
  createValidationLogs(externalSubjectId: string, input: ValidationInput, output: AIValidationResponse): Promise<boolean>;
  createManualValidationLog(externalSubjectId: string, mapId: string, input: ManualValidationLogRequest): Promise<boolean>;
  listValidationLogs(externalSubjectId: string, mapId: string): Promise<ValidationLogSummary[] | null>;
  listHypothesisSnapshots(externalSubjectId: string, mapId: string): Promise<HypothesisSnapshotSummary[] | null>;
  exportMarkdown(externalSubjectId: string, mapId: string): Promise<string | null>;
  listExports(externalSubjectId: string, mapId: string): Promise<ExportSummary[] | null>;
  deleteMap(externalSubjectId: string, mapId: string): Promise<boolean>;
  restoreMap(externalSubjectId: string, mapId: string): Promise<boolean>;
  purgeDeletedMaps(externalSubjectId: string, input: PurgeDeletedMapsRequest): Promise<PurgeDeletedMapsResult>;
  deleteProject(externalSubjectId: string, projectId: string): Promise<boolean>;
  restoreProject(externalSubjectId: string, projectId: string): Promise<boolean>;
  purgeDeletedProjects(externalSubjectId: string, input: PurgeDeletedProjectsRequest): Promise<PurgeDeletedProjectsResult>;
  deleteAccountData(externalSubjectId: string, input: DeleteAccountDataRequest): Promise<DeleteAccountDataResult>;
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

  async listMaps(externalSubjectId: string, projectId?: string, scope: MapListScope = "active"): Promise<MapSummary[]> {
    const maps = await this.client.map.findMany({
      where: {
        ...(scope === "active" ? { deletedAt: null } : scope === "deleted" ? { deletedAt: { not: null } } : {}),
        ...(projectId ? { projectId } : {}),
        project: {
          ...(scope === "deleted" ? {} : { deletedAt: null }),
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

  async saveMap(externalSubjectId: string, mapId: string, input: SaveMapRequest): Promise<SaveMapResult> {
    const document = toPersistenceMapDocument(input.draft);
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
    if (!existing) return { status: "not_found" };
    if (input.expected_revision !== undefined && input.expected_revision !== existing.revision) {
      return { status: "conflict", document: await this.loadOwnedMapDocument(externalSubjectId, mapId) };
    }

    const existingNodes = await this.client.node.findMany({
      where: { mapId, localId: { not: null } },
      select: { id: true, localId: true }
    });
    const existingNodeIdsByLocalId = new Map(existingNodes.flatMap((node) => (node.localId ? [[node.localId, node.id]] : [])));
    const nodeIds = new Map(
      document.nodes.map((node) => [node.localId, existingNodeIdsByLocalId.get(node.localId) ?? randomUUID()])
    );

    let revisionConflict = false;
    await this.client.$transaction(async (tx) => {
      const updatedMap = await tx.map.updateMany({
        where: {
          id: mapId,
          deletedAt: null,
          revision: existing.revision
        },
        data: {
          title: document.title,
          mode: document.mode,
          selectedNodeId: null,
          selectedPromptActionId: document.selectedPromptActionId,
          viewportJson: document.viewportJson === null ? Prisma.JsonNull : document.viewportJson,
          revision: { increment: 1 }
        }
      });
      if (updatedMap.count === 0) {
        revisionConflict = true;
        return;
      }

      await tx.nodeComment.deleteMany({ where: { node: { mapId } } });
      await tx.aiSuggestion.deleteMany({ where: { mapId } });
      await tx.edge.deleteMany({ where: { mapId } });

      for (const node of document.nodes) {
        const id = requiredMappedNodeId(nodeIds, node.localId);
        await tx.node.upsert({
          where: { id },
          create: {
            id,
            mapId,
            localId: node.localId,
            parentId: null,
            label: node.label,
            type: node.type,
            state: node.state,
            description: node.description,
            richContentJson: node.richContentJson ?? Prisma.DbNull,
            positionX: node.positionX,
            positionY: node.positionY,
            collapsed: node.collapsed,
            confidence: node.confidence,
            evidenceLevel: node.evidenceLevel,
            createdBy: node.createdBy,
            deletedAt: null
          },
          update: {
            localId: node.localId,
            parentId: null,
            label: node.label,
            type: node.type,
            state: node.state,
            description: node.description,
            richContentJson: node.richContentJson ?? Prisma.DbNull,
            positionX: node.positionX,
            positionY: node.positionY,
            collapsed: node.collapsed,
            confidence: node.confidence,
            evidenceLevel: node.evidenceLevel,
            createdBy: node.createdBy,
            deletedAt: null
          }
        });
      }

      for (const node of document.nodes) {
        await tx.node.update({
          where: { id: requiredMappedNodeId(nodeIds, node.localId) },
          data: { parentId: node.parentLocalId ? nodeIds.get(node.parentLocalId) ?? null : null }
        });
      }

      await tx.node.deleteMany({
        where: {
          mapId,
          id: { notIn: [...nodeIds.values()] }
        }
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
            localId: edge.localId,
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

    if (revisionConflict) {
      return { status: "conflict", document: await this.loadOwnedMapDocument(externalSubjectId, mapId) };
    }

    const saved = await this.loadOwnedMapDocument(externalSubjectId, mapId);
    return saved ? { status: "ok", document: saved } : { status: "not_found" };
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
          type: upper(input.suggestion.type ?? "idea"),
          state: "CONFIRMED",
          richContentJson: input.suggestion.initialBlocks
            ? ({ blocks: input.suggestion.initialBlocks, assets: [], updatedAt: new Date().toISOString() } as Prisma.InputJsonValue)
            : Prisma.DbNull,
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
            mapId: input.map_id,
            deletedAt: null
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

  async createManualHypothesisSnapshot(externalSubjectId: string, mapId: string, input: ManualHypothesisSnapshotRequest): Promise<boolean> {
    if (!(await this.loadOwnedMap(externalSubjectId, mapId))) return false;

    const nodeId = await this.resolveMapNodeId(mapId, input.node_id, input.local_node_id);
    await this.client.hypothesisSnapshot.create({
      data: {
        mapId,
        nodeId,
        who: input.hypothesis.who,
        problem: input.hypothesis.problem,
        solution: input.hypothesis.solution,
        revenue: input.hypothesis.revenue,
        validation: input.hypothesis.validation,
        confidence: upper(input.hypothesis.confidence),
        openQuestionsJson: input.hypothesis.open_questions as Prisma.InputJsonValue
      }
    });
    return true;
  }

  async createManualValidationLog(externalSubjectId: string, mapId: string, input: ManualValidationLogRequest): Promise<boolean> {
    if (!(await this.loadOwnedMap(externalSubjectId, mapId))) return false;

    const nodeId = await this.resolveMapNodeId(mapId, input.node_id, input.local_node_id);
    await this.client.validationLog.create({
      data: {
        mapId,
        nodeId,
        method: "MANUAL_SERVICE",
        target: input.target,
        question: input.question,
        successSignal: input.success_signal,
        resultSummary: input.result_summary,
        nextDecision: input.next_decision ?? null
      }
    });
    return true;
  }

  async listValidationLogs(externalSubjectId: string, mapId: string): Promise<ValidationLogSummary[] | null> {
    if (!(await this.loadOwnedMap(externalSubjectId, mapId))) return null;

    const logs = await this.client.validationLog.findMany({
      where: { mapId, deletedAt: null },
      include: { node: { select: { localId: true } } },
      orderBy: { createdAt: "desc" }
    });
    return logs.map((log) => ({
      id: log.id,
      map_id: log.mapId,
      node_id: log.nodeId,
      node_local_id: log.node?.localId ?? null,
      method: log.method,
      target: log.target,
      question: log.question,
      success_signal: log.successSignal,
      result_summary: log.resultSummary,
      next_decision: log.nextDecision,
      created_at: log.createdAt.toISOString()
    }));
  }

  async listHypothesisSnapshots(externalSubjectId: string, mapId: string): Promise<HypothesisSnapshotSummary[] | null> {
    if (!(await this.loadOwnedMap(externalSubjectId, mapId))) return null;

    const snapshots = await this.client.hypothesisSnapshot.findMany({
      where: { mapId, deletedAt: null },
      include: { node: { select: { localId: true } } },
      orderBy: { createdAt: "desc" }
    });
    return snapshots.map((snapshot) => ({
      id: snapshot.id,
      map_id: snapshot.mapId,
      node_id: snapshot.nodeId,
      node_local_id: snapshot.node?.localId ?? null,
      who: snapshot.who,
      problem: snapshot.problem,
      solution: snapshot.solution,
      revenue: snapshot.revenue,
      validation: snapshot.validation,
      confidence: snapshot.confidence,
      open_questions_json: snapshot.openQuestionsJson,
      created_at: snapshot.createdAt.toISOString()
    }));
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
      await tx.aiSuggestion.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.edge.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.node.updateMany({ where: { mapId }, data: { deletedAt } });
      await tx.map.update({
        where: { id: map.id },
        data: { deletedAt }
      });
    });
    return true;
  }

  async listExports(externalSubjectId: string, mapId: string): Promise<ExportSummary[] | null> {
    if (!(await this.loadOwnedMap(externalSubjectId, mapId))) return null;

    const exports = await this.client.export.findMany({
      where: { mapId, deletedAt: null },
      orderBy: { createdAt: "desc" }
    });
    return exports.map((item) => ({
      id: item.id,
      map_id: item.mapId,
      format: item.format,
      title: item.title,
      metadata_json: item.metadataJson,
      created_at: item.createdAt.toISOString()
    }));
  }

  async restoreMap(externalSubjectId: string, mapId: string): Promise<boolean> {
    const map = await this.client.map.findFirst({
      where: {
        id: mapId,
        deletedAt: { not: null },
        project: {
          deletedAt: null,
          owner: { externalSubjectId, deletedAt: null }
        }
      },
      select: { id: true }
    });
    if (!map) return false;

    await this.client.$transaction(async (tx) => {
      await tx.map.update({ where: { id: map.id }, data: { deletedAt: null } });
      await tx.node.updateMany({ where: { mapId }, data: { deletedAt: null } });
      await tx.edge.updateMany({ where: { mapId }, data: { deletedAt: null } });
      await tx.validationLog.updateMany({ where: { mapId }, data: { deletedAt: null } });
      await tx.hypothesisSnapshot.updateMany({ where: { mapId }, data: { deletedAt: null } });
      await tx.export.updateMany({ where: { mapId }, data: { deletedAt: null } });
      await tx.aiSuggestion.updateMany({ where: { mapId }, data: { deletedAt: null } });
      await tx.nodeComment.updateMany({ where: { node: { mapId } }, data: { deletedAt: null } });
    });
    return true;
  }

  async purgeDeletedMaps(externalSubjectId: string, input: PurgeDeletedMapsRequest): Promise<PurgeDeletedMapsResult> {
    const before = input.before ? new Date(input.before) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const maps = await this.client.map.findMany({
      where: {
        deletedAt: { not: null, lte: before },
        project: {
          owner: { externalSubjectId, deletedAt: null }
        }
      },
      select: { id: true }
    });
    const mapIds = maps.map((map) => map.id);
    if (mapIds.length === 0) return { purged_maps: 0 };

    await this.client.$transaction(async (tx) => {
      await tx.nodeComment.deleteMany({ where: { node: { mapId: { in: mapIds } } } });
      await tx.validationLog.deleteMany({ where: { mapId: { in: mapIds } } });
      await tx.hypothesisSnapshot.deleteMany({ where: { mapId: { in: mapIds } } });
      await tx.export.deleteMany({ where: { mapId: { in: mapIds } } });
      await tx.aiSuggestion.deleteMany({ where: { mapId: { in: mapIds } } });
      await tx.edge.deleteMany({ where: { mapId: { in: mapIds } } });
      await tx.node.deleteMany({ where: { mapId: { in: mapIds } } });
      await tx.map.deleteMany({ where: { id: { in: mapIds } } });
    });
    return { purged_maps: mapIds.length };
  }

  async deleteProject(externalSubjectId: string, projectId: string): Promise<boolean> {
    const project = await this.client.project.findFirst({
      where: {
        id: projectId,
        deletedAt: null,
        owner: { externalSubjectId, deletedAt: null }
      },
      select: { id: true }
    });
    if (!project) return false;

    await this.client.$transaction(async (tx) => {
      const deletedAt = new Date();
      const maps = await tx.map.findMany({ where: { projectId, deletedAt: null }, select: { id: true } });
      const mapIds = maps.map((map) => map.id);

      if (mapIds.length > 0) {
        await tx.nodeComment.updateMany({ where: { node: { mapId: { in: mapIds } } }, data: { deletedAt } });
        await tx.validationLog.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt } });
        await tx.hypothesisSnapshot.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt } });
        await tx.export.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt } });
        await tx.aiSuggestion.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt } });
        await tx.edge.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt } });
        await tx.node.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt } });
        await tx.map.updateMany({ where: { id: { in: mapIds } }, data: { deletedAt } });
      }

      await tx.project.update({ where: { id: project.id }, data: { deletedAt } });
    });
    return true;
  }

  async restoreProject(externalSubjectId: string, projectId: string): Promise<boolean> {
    const project = await this.client.project.findFirst({
      where: {
        id: projectId,
        deletedAt: { not: null },
        owner: { externalSubjectId, deletedAt: null }
      },
      select: { id: true }
    });
    if (!project) return false;

    await this.client.$transaction(async (tx) => {
      const maps = await tx.map.findMany({ where: { projectId }, select: { id: true } });
      const mapIds = maps.map((map) => map.id);

      await tx.project.update({ where: { id: project.id }, data: { deletedAt: null } });
      if (mapIds.length > 0) {
        await tx.map.updateMany({ where: { id: { in: mapIds } }, data: { deletedAt: null } });
        await tx.node.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt: null } });
        await tx.edge.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt: null } });
        await tx.aiSuggestion.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt: null } });
        await tx.validationLog.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt: null } });
        await tx.hypothesisSnapshot.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt: null } });
        await tx.export.updateMany({ where: { mapId: { in: mapIds } }, data: { deletedAt: null } });
        await tx.nodeComment.updateMany({ where: { node: { mapId: { in: mapIds } } }, data: { deletedAt: null } });
      }
    });
    return true;
  }

  async purgeDeletedProjects(externalSubjectId: string, input: PurgeDeletedProjectsRequest): Promise<PurgeDeletedProjectsResult> {
    const before = input.before ? new Date(input.before) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const projects = await this.client.project.findMany({
      where: {
        deletedAt: { not: null, lte: before },
        owner: { externalSubjectId, deletedAt: null }
      },
      select: { id: true }
    });
    const projectIds = projects.map((project) => project.id);
    if (projectIds.length === 0) return { purged_projects: 0 };

    await this.client.project.deleteMany({ where: { id: { in: projectIds } } });
    return { purged_projects: projectIds.length };
  }

  async deleteAccountData(externalSubjectId: string, _input: DeleteAccountDataRequest): Promise<DeleteAccountDataResult> {
    await this.client.user.deleteMany({
      where: { externalSubjectId }
    });
    return { deleted: true };
  }

  async importLocalDraft(externalSubjectId: string, input: ImportLocalDraftRequest): Promise<ImportLocalDraftResult> {
    const document = toPersistenceMapDocument(input.draft);
    const nodeIds = new Map(document.nodes.map((node) => [node.localId, randomUUID()]));
    const mapId = randomUUID();

    return this.client.$transaction(async (tx) => {
      const user = await tx.user.upsert({ where: { externalSubjectId }, update: {}, create: { externalSubjectId } });
      if (input.import_id) {
        const existingProject = await tx.project.findFirst({
          where: {
            ownerId: user.id,
            importClientId: input.import_id,
            deletedAt: null
          },
          include: { maps: { where: { deletedAt: null }, orderBy: { createdAt: "asc" }, take: 1 } }
        });
        const existingMap = existingProject?.maps[0];
        if (existingProject && existingMap) {
          return {
            project_id: existingProject.id,
            map_id: existingMap.id,
            revision: existingMap.revision
          };
        }
      }
      const project = await tx.project.create({
        data: {
          ownerId: user.id,
          importClientId: input.import_id ?? null,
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
          localId: node.localId,
          parentId: node.parentLocalId ? nodeIds.get(node.parentLocalId) ?? null : null,
          label: node.label,
          type: node.type,
          state: node.state,
          description: node.description,
          richContentJson: node.richContentJson ?? Prisma.DbNull,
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
            localId: edge.localId,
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
        map_id: map.id,
        revision: map.revision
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
        aiSuggestions: { where: { deletedAt: null }, orderBy: { createdAt: "asc" } }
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
        local_id: node.localId,
        parent_id: node.parentId,
        label: node.label,
        type: node.type,
        state: node.state,
        description: node.description,
        rich_content_json: node.richContentJson,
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
        local_id: edge.localId,
        source_node_id: edge.sourceNodeId,
        target_node_id: edge.targetNodeId,
        type: edge.type,
        state: edge.state,
        created_by: edge.createdBy
      })),
      suggestions: map.aiSuggestions.map((suggestion) => ({
        id: suggestion.id,
        local_id: suggestion.localId,
        source_node_id: suggestion.sourceNodeId,
        action: suggestion.action,
        status: suggestion.status,
        schema_version: suggestion.schemaVersion,
        suggested_nodes_json: suggestion.suggestedNodesJson,
        suggested_questions_json: suggestion.suggestedQuestionsJson
      })),
      node_comments: comments.map((comment) => ({
        id: comment.id,
        local_id: comment.localId,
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

  private async resolveMapNodeId(mapId: string, nodeId?: string | null, localNodeId?: string): Promise<string | null> {
    if (nodeId && (await this.nodeBelongsToMap(mapId, nodeId))) return nodeId;
    if (!localNodeId) return null;

    const node = await this.client.node.findFirst({
      where: {
        mapId,
        localId: localNodeId,
        deletedAt: null
      },
      select: { id: true }
    });
    return node?.id ?? null;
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
    revision: map.revision,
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
  richContentJson?: Prisma.JsonValue | null;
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
    rich_content_json: node.richContentJson,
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
    ...document.nodes.flatMap((node) => {
      const rich = richContentMarkdown(node.rich_content_json);
      return rich ? ["", `### ${node.label} rich content`, rich] : [];
    }),
    "",
    "## Next Actions",
    document.suggestions.length > 0
      ? "- Review remaining AI suggestions and accept the strongest next branch."
      : "- Generate or accept map nodes before producing a full report."
  ].join("\n");
}

function richContentMarkdown(value: unknown): string {
  if (!value || typeof value !== "object" || !("blocks" in value) || !Array.isArray((value as { blocks?: unknown }).blocks)) return "";
  const content = value as { blocks: unknown[]; assets?: unknown };
  const assets = Array.isArray(content.assets) ? content.assets : [];
  const assetById = new Map(assets.flatMap((asset): Array<[string, Record<string, unknown>]> => {
    if (!asset || typeof asset !== "object" || typeof (asset as { id?: unknown }).id !== "string") return [];
    return [[(asset as { id: string }).id, asset as Record<string, unknown>]];
  }));
  return content.blocks.map((block) => richBlockMarkdown(block, assetById)).filter(Boolean).join("\n\n");
}

function richBlockMarkdown(block: unknown, assetById: Map<string, Record<string, unknown>>): string {
  if (!block || typeof block !== "object" || typeof (block as { type?: unknown }).type !== "string") return "";
  const record = block as Record<string, unknown>;
  const text = typeof record["text"] === "string" ? record["text"] : "";
  switch (record["type"]) {
    case "heading":
      return `#### ${text}`;
    case "paragraph":
      return text;
    case "hypothesis":
      return `#### 仮説\n${text}`;
    case "evidence":
      return `#### 根拠\n${text}`;
    case "validation_action":
      return `#### 検証アクション\n${text}`;
    case "bullet_list":
      return richItems(record["items"]).map((item) => `- ${item.text}`).join("\n");
    case "checklist":
      return richItems(record["items"]).map((item) => `- [${item.checked ? "x" : " "}] ${item.text}`).join("\n");
    case "simple_table":
      return richTable(record["rows"]);
    case "link_quote":
      return [`> ${typeof record["quote"] === "string" ? record["quote"] : ""}`, typeof record["url"] === "string" ? `Source: ${record["url"]}` : ""].filter(Boolean).join("\n");
    case "image": {
      const assetId = typeof record["assetId"] === "string" ? record["assetId"] : "";
      const asset = assetById.get(assetId);
      const label = typeof record["altText"] === "string" && record["altText"] ? record["altText"] : typeof asset?.["displayName"] === "string" ? asset["displayName"] : "image";
      const objectKey = typeof asset?.["objectKey"] === "string" ? asset["objectKey"] : label;
      return `![${label}](${objectKey})`;
    }
    default:
      return "";
  }
}

function richItems(value: unknown): Array<{ text: string; checked?: boolean }> {
  return Array.isArray(value)
    ? value.flatMap((item): Array<{ text: string; checked?: boolean }> => {
      if (!item || typeof item !== "object" || typeof (item as { text?: unknown }).text !== "string") return [];
      return [{ text: (item as { text: string }).text, checked: (item as { checked?: unknown }).checked === true }];
    })
    : [];
}

function richTable(value: unknown): string {
  if (!Array.isArray(value) || value.length === 0) return "";
  const rows = value.map((row) => Array.isArray(row) ? row.map((cell) => typeof cell === "string" ? cell : "") : [""]);
  const width = Math.max(...rows.map((row) => row.length), 1);
  const normalized = rows.map((row) => Array.from({ length: width }, (_item, index) => row[index] ?? ""));
  const [head = Array.from({ length: width }, () => ""), ...body] = normalized;
  return [
    `| ${head.join(" | ")} |`,
    `| ${Array.from({ length: width }, () => "---").join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`)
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
      localId: suggestion.localId,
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
      localId: comment.localId,
      body: comment.body,
      commenterLabel: comment.commenterLabel,
      scope: comment.scope,
      createdBy: "USER"
    }))
  });
}
