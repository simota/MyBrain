-- Initial persistence schema for an empty PostgreSQL database.
-- Production note: this migration is additive from an empty schema. If adapting it to a database
-- that already contains large tables, review index creation separately and prefer concurrent indexes.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "NodeType" AS ENUM ('ROOT', 'IDEA', 'CUSTOMER', 'PROBLEM', 'SOLUTION', 'REVENUE', 'COMPETITOR', 'RISK', 'MVP', 'LEARNING');

-- CreateEnum
CREATE TYPE "NodeState" AS ENUM ('CONFIRMED', 'EDITED', 'HYPOTHESIS', 'VALIDATING', 'LEARNED', 'REJECTED', 'FOCUSED');

-- CreateEnum
CREATE TYPE "EdgeType" AS ENUM ('HIERARCHY', 'RELATION', 'ALTERNATIVE', 'RISK', 'VALIDATION');

-- CreateEnum
CREATE TYPE "EdgeState" AS ENUM ('SUGGESTION', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "CreatedBy" AS ENUM ('USER', 'AI');

-- CreateEnum
CREATE TYPE "Confidence" AS ENUM ('UNKNOWN', 'LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "EvidenceLevel" AS ENUM ('NONE', 'ASSUMPTION', 'INTERVIEW', 'LANDING_PAGE', 'PAID_COMMITMENT');

-- CreateEnum
CREATE TYPE "MapMode" AS ENUM ('DIVERGENCE', 'DEEP_DIVE', 'EVALUATION', 'VALIDATION');

-- CreateEnum
CREATE TYPE "SuggestionStatus" AS ENUM ('SHOWN', 'ACCEPTED', 'EDITED', 'DISMISSED', 'REGENERATED');

-- CreateEnum
CREATE TYPE "ValidationMethod" AS ENUM ('INTERVIEW', 'LP', 'MOCK', 'MANUAL_SERVICE', 'MVP');

-- CreateEnum
CREATE TYPE "NextDecision" AS ENUM ('CONTINUE', 'PIVOT', 'REJECT', 'REFINE');

-- CreateEnum
CREATE TYPE "ExportFormat" AS ENUM ('MARKDOWN');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "external_subject_id" TEXT NOT NULL,
    "email" TEXT,
    "display_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maps" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "mode" "MapMode" NOT NULL DEFAULT 'DIVERGENCE',
    "viewport_json" JSONB,
    "selected_node_id" UUID,
    "selected_prompt_action_id" TEXT NOT NULL DEFAULT 'customer_profile',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "maps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nodes" (
    "id" UUID NOT NULL,
    "map_id" UUID NOT NULL,
    "parent_id" UUID,
    "label" TEXT NOT NULL,
    "type" "NodeType" NOT NULL,
    "state" "NodeState" NOT NULL DEFAULT 'CONFIRMED',
    "description" TEXT NOT NULL DEFAULT '',
    "position_x" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "position_y" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "collapsed" BOOLEAN NOT NULL DEFAULT false,
    "confidence" "Confidence" NOT NULL DEFAULT 'UNKNOWN',
    "evidence_level" "EvidenceLevel" NOT NULL DEFAULT 'ASSUMPTION',
    "created_by" "CreatedBy" NOT NULL DEFAULT 'USER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edges" (
    "id" UUID NOT NULL,
    "map_id" UUID NOT NULL,
    "source_node_id" UUID NOT NULL,
    "target_node_id" UUID NOT NULL,
    "type" "EdgeType" NOT NULL,
    "state" "EdgeState" NOT NULL DEFAULT 'CONFIRMED',
    "created_by" "CreatedBy" NOT NULL DEFAULT 'USER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "edges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_suggestions" (
    "id" UUID NOT NULL,
    "map_id" UUID NOT NULL,
    "source_node_id" UUID,
    "action" TEXT NOT NULL,
    "suggested_nodes_json" JSONB NOT NULL,
    "suggested_questions_json" JSONB NOT NULL,
    "status" "SuggestionStatus" NOT NULL DEFAULT 'SHOWN',
    "schema_version" TEXT NOT NULL DEFAULT 'ai.v1',
    "accepted_node_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "validation_logs" (
    "id" UUID NOT NULL,
    "map_id" UUID NOT NULL,
    "node_id" UUID,
    "method" "ValidationMethod" NOT NULL,
    "target" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "success_signal" TEXT NOT NULL,
    "result_summary" TEXT,
    "next_decision" "NextDecision",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "validation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hypothesis_snapshots" (
    "id" UUID NOT NULL,
    "map_id" UUID NOT NULL,
    "node_id" UUID,
    "who" TEXT NOT NULL,
    "problem" TEXT NOT NULL,
    "solution" TEXT NOT NULL,
    "revenue" TEXT NOT NULL,
    "validation" TEXT NOT NULL,
    "confidence" "Confidence" NOT NULL DEFAULT 'UNKNOWN',
    "open_questions_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hypothesis_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "node_comments" (
    "id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "commenter_label" TEXT,
    "scope" TEXT,
    "created_by" "CreatedBy" NOT NULL DEFAULT 'USER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "node_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exports" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "map_id" UUID NOT NULL,
    "format" "ExportFormat" NOT NULL DEFAULT 'MARKDOWN',
    "title" TEXT NOT NULL,
    "metadata_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "exports_pkey" PRIMARY KEY ("id")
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
CREATE INDEX "ai_suggestions_map_id_idx" ON "ai_suggestions"("map_id");

-- CreateIndex
CREATE INDEX "ai_suggestions_map_id_source_node_id_status_idx" ON "ai_suggestions"("map_id", "source_node_id", "status");

-- CreateIndex
CREATE INDEX "ai_suggestions_source_node_id_idx" ON "ai_suggestions"("source_node_id");

-- CreateIndex
CREATE INDEX "ai_suggestions_status_idx" ON "ai_suggestions"("status");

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
CREATE INDEX "exports_project_id_idx" ON "exports"("project_id");

-- CreateIndex
CREATE INDEX "exports_map_id_idx" ON "exports"("map_id");

-- CreateIndex
CREATE INDEX "exports_deleted_at_idx" ON "exports"("deleted_at");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maps" ADD CONSTRAINT "maps_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edges" ADD CONSTRAINT "edges_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edges" ADD CONSTRAINT "edges_source_node_id_fkey" FOREIGN KEY ("source_node_id") REFERENCES "nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edges" ADD CONSTRAINT "edges_target_node_id_fkey" FOREIGN KEY ("target_node_id") REFERENCES "nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_source_node_id_fkey" FOREIGN KEY ("source_node_id") REFERENCES "nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_accepted_node_id_fkey" FOREIGN KEY ("accepted_node_id") REFERENCES "nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "validation_logs" ADD CONSTRAINT "validation_logs_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "validation_logs" ADD CONSTRAINT "validation_logs_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hypothesis_snapshots" ADD CONSTRAINT "hypothesis_snapshots_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hypothesis_snapshots" ADD CONSTRAINT "hypothesis_snapshots_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "node_comments" ADD CONSTRAINT "node_comments_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exports" ADD CONSTRAINT "exports_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exports" ADD CONSTRAINT "exports_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;
