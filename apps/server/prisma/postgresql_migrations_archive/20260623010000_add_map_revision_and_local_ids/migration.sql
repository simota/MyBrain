ALTER TABLE "maps" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "nodes" ADD COLUMN "local_id" TEXT;
ALTER TABLE "edges" ADD COLUMN "local_id" TEXT;
ALTER TABLE "ai_suggestions" ADD COLUMN "local_id" TEXT;
ALTER TABLE "node_comments" ADD COLUMN "local_id" TEXT;

CREATE UNIQUE INDEX "nodes_map_id_local_id_key" ON "nodes"("map_id", "local_id");
CREATE UNIQUE INDEX "edges_map_id_local_id_key" ON "edges"("map_id", "local_id");
CREATE UNIQUE INDEX "ai_suggestions_map_id_local_id_key" ON "ai_suggestions"("map_id", "local_id");
CREATE UNIQUE INDEX "node_comments_node_id_local_id_key" ON "node_comments"("node_id", "local_id");
