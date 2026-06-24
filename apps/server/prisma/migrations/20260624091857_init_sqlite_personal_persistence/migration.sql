-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "external_subject_id" TEXT NOT NULL,
    "email" TEXT,
    "display_name" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME
);

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "owner_id" TEXT NOT NULL,
    "import_client_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME,
    CONSTRAINT "projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "maps" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "project_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'DIVERGENCE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "viewport_json" JSONB,
    "selected_node_id" TEXT,
    "selected_prompt_action_id" TEXT NOT NULL DEFAULT 'customer_profile',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME,
    CONSTRAINT "maps_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "nodes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "map_id" TEXT NOT NULL,
    "local_id" TEXT,
    "parent_id" TEXT,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "description" TEXT NOT NULL DEFAULT '',
    "rich_content_json" JSONB,
    "position_x" REAL NOT NULL DEFAULT 0,
    "position_y" REAL NOT NULL DEFAULT 0,
    "collapsed" BOOLEAN NOT NULL DEFAULT false,
    "confidence" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "evidence_level" TEXT NOT NULL DEFAULT 'ASSUMPTION',
    "created_by" TEXT NOT NULL DEFAULT 'USER',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME,
    CONSTRAINT "nodes_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "nodes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "nodes" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "edges" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "map_id" TEXT NOT NULL,
    "local_id" TEXT,
    "source_node_id" TEXT NOT NULL,
    "target_node_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "created_by" TEXT NOT NULL DEFAULT 'USER',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME,
    CONSTRAINT "edges_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "edges_source_node_id_fkey" FOREIGN KEY ("source_node_id") REFERENCES "nodes" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "edges_target_node_id_fkey" FOREIGN KEY ("target_node_id") REFERENCES "nodes" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ai_suggestions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "map_id" TEXT NOT NULL,
    "local_id" TEXT,
    "source_node_id" TEXT,
    "action" TEXT NOT NULL,
    "suggested_nodes_json" JSONB NOT NULL,
    "suggested_questions_json" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SHOWN',
    "schema_version" TEXT NOT NULL DEFAULT 'ai.v1',
    "accepted_node_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME,
    CONSTRAINT "ai_suggestions_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_suggestions_source_node_id_fkey" FOREIGN KEY ("source_node_id") REFERENCES "nodes" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ai_suggestions_accepted_node_id_fkey" FOREIGN KEY ("accepted_node_id") REFERENCES "nodes" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "validation_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "map_id" TEXT NOT NULL,
    "node_id" TEXT,
    "method" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "success_signal" TEXT NOT NULL,
    "result_summary" TEXT,
    "next_decision" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME,
    CONSTRAINT "validation_logs_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "validation_logs_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "hypothesis_snapshots" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "map_id" TEXT NOT NULL,
    "node_id" TEXT,
    "who" TEXT NOT NULL,
    "problem" TEXT NOT NULL,
    "solution" TEXT NOT NULL,
    "revenue" TEXT NOT NULL,
    "validation" TEXT NOT NULL,
    "confidence" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "open_questions_json" JSONB NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" DATETIME,
    CONSTRAINT "hypothesis_snapshots_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hypothesis_snapshots_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "node_comments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "node_id" TEXT NOT NULL,
    "local_id" TEXT,
    "body" TEXT NOT NULL,
    "commenter_label" TEXT,
    "scope" TEXT,
    "created_by" TEXT NOT NULL DEFAULT 'USER',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME,
    CONSTRAINT "node_comments_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "exports" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "project_id" TEXT NOT NULL,
    "map_id" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'MARKDOWN',
    "title" TEXT NOT NULL,
    "metadata_json" JSONB NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" DATETIME,
    CONSTRAINT "exports_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exports_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "users_external_subject_id_key" ON "users"("external_subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "projects_owner_id_idx" ON "projects"("owner_id");

-- CreateIndex
CREATE INDEX "projects_owner_id_updated_at_idx" ON "projects"("owner_id", "updated_at");

-- CreateIndex
CREATE INDEX "projects_deleted_at_idx" ON "projects"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "projects_owner_id_import_client_id_key" ON "projects"("owner_id", "import_client_id");

-- CreateIndex
CREATE INDEX "maps_project_id_idx" ON "maps"("project_id");

-- CreateIndex
CREATE INDEX "maps_project_id_updated_at_idx" ON "maps"("project_id", "updated_at");

-- CreateIndex
CREATE INDEX "maps_deleted_at_idx" ON "maps"("deleted_at");

-- CreateIndex
CREATE INDEX "nodes_map_id_idx" ON "nodes"("map_id");

-- CreateIndex
CREATE INDEX "nodes_map_id_parent_id_idx" ON "nodes"("map_id", "parent_id");

-- CreateIndex
CREATE INDEX "nodes_map_id_state_idx" ON "nodes"("map_id", "state");

-- CreateIndex
CREATE INDEX "nodes_deleted_at_idx" ON "nodes"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "nodes_map_id_local_id_key" ON "nodes"("map_id", "local_id");

-- CreateIndex
CREATE INDEX "edges_map_id_idx" ON "edges"("map_id");

-- CreateIndex
CREATE INDEX "edges_map_id_source_node_id_idx" ON "edges"("map_id", "source_node_id");

-- CreateIndex
CREATE INDEX "edges_map_id_target_node_id_idx" ON "edges"("map_id", "target_node_id");

-- CreateIndex
CREATE INDEX "edges_source_node_id_idx" ON "edges"("source_node_id");

-- CreateIndex
CREATE INDEX "edges_target_node_id_idx" ON "edges"("target_node_id");

-- CreateIndex
CREATE INDEX "edges_deleted_at_idx" ON "edges"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "edges_map_id_local_id_key" ON "edges"("map_id", "local_id");

-- CreateIndex
CREATE INDEX "ai_suggestions_map_id_idx" ON "ai_suggestions"("map_id");

-- CreateIndex
CREATE INDEX "ai_suggestions_map_id_source_node_id_status_idx" ON "ai_suggestions"("map_id", "source_node_id", "status");

-- CreateIndex
CREATE INDEX "ai_suggestions_source_node_id_idx" ON "ai_suggestions"("source_node_id");

-- CreateIndex
CREATE INDEX "ai_suggestions_status_idx" ON "ai_suggestions"("status");

-- CreateIndex
CREATE INDEX "ai_suggestions_deleted_at_idx" ON "ai_suggestions"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_suggestions_map_id_local_id_key" ON "ai_suggestions"("map_id", "local_id");

-- CreateIndex
CREATE INDEX "validation_logs_map_id_idx" ON "validation_logs"("map_id");

-- CreateIndex
CREATE INDEX "validation_logs_map_id_node_id_created_at_idx" ON "validation_logs"("map_id", "node_id", "created_at");

-- CreateIndex
CREATE INDEX "validation_logs_node_id_idx" ON "validation_logs"("node_id");

-- CreateIndex
CREATE INDEX "validation_logs_deleted_at_idx" ON "validation_logs"("deleted_at");

-- CreateIndex
CREATE INDEX "hypothesis_snapshots_map_id_idx" ON "hypothesis_snapshots"("map_id");

-- CreateIndex
CREATE INDEX "hypothesis_snapshots_map_id_created_at_idx" ON "hypothesis_snapshots"("map_id", "created_at");

-- CreateIndex
CREATE INDEX "hypothesis_snapshots_node_id_idx" ON "hypothesis_snapshots"("node_id");

-- CreateIndex
CREATE INDEX "hypothesis_snapshots_deleted_at_idx" ON "hypothesis_snapshots"("deleted_at");

-- CreateIndex
CREATE INDEX "node_comments_node_id_idx" ON "node_comments"("node_id");

-- CreateIndex
CREATE INDEX "node_comments_deleted_at_idx" ON "node_comments"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "node_comments_node_id_local_id_key" ON "node_comments"("node_id", "local_id");

-- CreateIndex
CREATE INDEX "exports_project_id_idx" ON "exports"("project_id");

-- CreateIndex
CREATE INDEX "exports_map_id_idx" ON "exports"("map_id");

-- CreateIndex
CREATE INDEX "exports_deleted_at_idx" ON "exports"("deleted_at");
