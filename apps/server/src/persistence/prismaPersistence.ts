import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { getPrismaClient } from "../db/prisma.js";
import { toPersistenceMapDocument, type ImportLocalDraftRequest } from "../persistenceSchemas.js";

export interface ImportLocalDraftResult {
  project_id: string;
  map_id: string;
}

export interface PersistenceService {
  importLocalDraft(externalSubjectId: string, input: ImportLocalDraftRequest): Promise<ImportLocalDraftResult>;
}

export class PrismaPersistenceService implements PersistenceService {
  constructor(private readonly client: PrismaClient) {}

  async importLocalDraft(externalSubjectId: string, input: ImportLocalDraftRequest): Promise<ImportLocalDraftResult> {
    const document = toPersistenceMapDocument(input.draft);
    const nodeIds = new Map(document.nodes.map((node) => [node.localId, randomUUID()]));
    const mapId = randomUUID();

    return this.client.$transaction(async (tx) => {
      const user = await tx.user.upsert({
        where: { externalSubjectId },
        update: {},
        create: { externalSubjectId }
      });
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

      if (document.suggestions.length > 0) {
        await tx.aiSuggestion.createMany({
          data: document.suggestions.map((suggestion) => ({
            mapId: map.id,
            sourceNodeId: nodeIds.get(suggestion.sourceNodeLocalId) ?? null,
            action: suggestion.action,
            schemaVersion: suggestion.schemaVersion,
            suggestedNodesJson: suggestion.suggestedNodesJson as Prisma.InputJsonValue,
            suggestedQuestionsJson: suggestion.suggestedQuestionsJson as Prisma.InputJsonValue,
            status: suggestion.status
          }))
        });
      }

      if (document.nodeComments.length > 0) {
        await tx.nodeComment.createMany({
          data: document.nodeComments.map((comment) => ({
            nodeId: requiredMappedNodeId(nodeIds, comment.nodeLocalId),
            body: comment.body,
            commenterLabel: comment.commenterLabel,
            scope: comment.scope,
            createdBy: "USER"
          }))
        });
      }

      return {
        project_id: project.id,
        map_id: map.id
      };
    });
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
