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
      markdownContent: {
        body: "### 仮説\n見積もり準備を短縮できる\n\n![現状フロー](maps/map-1/nodes/customer-1/flow.png)",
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
      initialMarkdown: "深掘り候補として保持する。",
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
    expect(mapped.nodes.find((node) => node.localId === "customer-1")?.markdownContentJson).toEqual(expect.objectContaining({
      body: expect.stringContaining("見積もり準備を短縮できる")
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

  it("rejects unsafe markdown HTML", () => {
    const parsed = LocalIdeaMapDraftSchema.safeParse({
      ...validDraft,
      nodes: validDraft.nodes.map((node) =>
        node.id === "customer-1"
          ? {
            ...node,
            markdownContent: {
              body: "<script>alert(1)</script>",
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
