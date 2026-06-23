import { describe, expect, it } from "vitest";
import { LocalIdeaMapDraftSchema, toPersistenceMapDocument, type LocalIdeaMapDraft } from "./persistenceSchemas.js";

const validDraft: LocalIdeaMapDraft = {
  version: 1,
  hasStarted: true,
  theme: "製造業営業AI",
  mode: "深掘り",
  nodes: [
    {
      id: "root",
      label: "製造業営業AI",
      type: "root",
      state: "confirmed",
      position: { left: "50%", top: "10%" },
      createdBy: "user"
    },
    {
      id: "customer-1",
      label: "中堅製造業の営業責任者",
      type: "customer",
      state: "edited",
      description: "見積もり前の情報整理に時間がかかる。",
      richContent: {
        blocks: [
          { id: "rich-block-1", type: "hypothesis", text: "見積もり準備を短縮できる" },
          {
            id: "rich-block-2",
            type: "image",
            assetId: "rich-asset-1",
            altText: "現状フロー",
            displayName: "flow.png"
          }
        ],
        assets: [
          {
            id: "rich-asset-1",
            type: "image",
            objectKey: "maps/map-1/nodes/customer-1/rich-asset-1-flow.png",
            displayUrl: "ideamap-object://maps/map-1/nodes/customer-1/rich-asset-1-flow.png",
            mimeType: "image/png",
            size: 128,
            displayName: "flow.png",
            createdAt: "2026-06-23T00:00:00.000Z"
          }
        ],
        updatedAt: "2026-06-23T00:00:00.000Z"
      },
      position: { right: "25%", bottom: "40%" },
      parentId: "root",
      createdBy: "ai",
      confidence: "low",
      evidenceLevel: "assumption"
    }
  ],
  connections: [
    {
      id: "connection-root-customer-1",
      sourceNodeId: "root",
      targetNodeId: "customer-1",
      kind: "custom"
    }
  ],
  ghosts: [
    {
      id: "ghost-problem-1",
      label: "情報が散らばる",
      type: "problem",
      reason: "深掘り候補として保持する。",
      position: { left: "75%", top: "60%" },
      parentId: "customer-1"
    }
  ],
  nodeComments: [
    {
      id: "local-comment-1",
      nodeId: "customer-1",
      body: "次回インタビューで確認する。",
      commenterLabel: "Local teammate",
      createdAtLabel: "now",
      scope: "local_mock"
    }
  ],
  selectedNodeId: "customer-1",
  selectedPromptActionId: "customer_profile"
};

describe("persistence draft schemas", () => {
  it("maps a local IdeaMap draft into a persistence document without promoting ghosts", () => {
    const parsed = LocalIdeaMapDraftSchema.safeParse(validDraft);
    expect(parsed.success).toBe(true);
    if (!parsed.success) throw new Error("valid draft did not parse");

    const mapped = toPersistenceMapDocument(parsed.data);

    expect(mapped).toMatchObject({
      title: "製造業営業AI",
      mode: "DEEP_DIVE",
      selectedNodeLocalId: "customer-1",
      selectedPromptActionId: "customer_profile"
    });
    expect(mapped.nodes).toHaveLength(2);
    expect(mapped.nodes.find((node) => node.localId === "customer-1")?.richContentJson).toEqual(expect.objectContaining({
      blocks: expect.arrayContaining([{ id: "rich-block-1", type: "hypothesis", text: "見積もり準備を短縮できる" }])
    }));
    expect(mapped.nodes.some((node) => node.localId === "ghost-problem-1")).toBe(false);
    expect(mapped.suggestions).toHaveLength(1);
    expect(mapped.suggestions[0]).toMatchObject({
      localId: "ghost-problem-1",
      sourceNodeLocalId: "customer-1",
      status: "SHOWN"
    });
  });

  it("converts percentage-like CSS positions into numeric coordinates", () => {
    const parsed = LocalIdeaMapDraftSchema.parse(validDraft);
    const mapped = toPersistenceMapDocument(parsed);
    const customer = mapped.nodes.find((node) => node.localId === "customer-1");

    expect(customer).toMatchObject({
      positionX: 75,
      positionY: 60
    });
  });

  it("rejects drafts whose selected node is missing", () => {
    const parsed = LocalIdeaMapDraftSchema.safeParse({ ...validDraft, selectedNodeId: "missing-node" });

    expect(parsed.success).toBe(false);
  });

  it("rejects connections and comments that reference missing nodes", () => {
    const parsed = LocalIdeaMapDraftSchema.safeParse({
      ...validDraft,
      connections: [{ id: "bad", sourceNodeId: "root", targetNodeId: "missing", kind: "custom" }],
      nodeComments: [{ ...validDraft.nodeComments[0], nodeId: "missing" }]
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects unsafe rich content HTML", () => {
    const parsed = LocalIdeaMapDraftSchema.safeParse({
      ...validDraft,
      nodes: validDraft.nodes.map((node) =>
        node.id === "customer-1"
          ? {
            ...node,
            richContent: {
              blocks: [{ id: "rich-block-bad", type: "paragraph", text: "<script>alert(1)</script>" }],
              assets: [],
              updatedAt: "2026-06-23T00:00:00.000Z"
            }
          }
          : node
      )
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects image blocks whose asset reference is missing", () => {
    const parsed = LocalIdeaMapDraftSchema.safeParse({
      ...validDraft,
      nodes: validDraft.nodes.map((node) =>
        node.id === "customer-1"
          ? {
            ...node,
            richContent: {
              blocks: [{ id: "rich-block-image", type: "image", assetId: "missing", altText: "", displayName: "missing.png" }],
              assets: [],
              updatedAt: "2026-06-23T00:00:00.000Z"
            }
          }
          : node
      )
    });

    expect(parsed.success).toBe(false);
  });
}
);
