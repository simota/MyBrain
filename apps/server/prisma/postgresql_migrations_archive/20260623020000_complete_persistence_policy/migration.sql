ALTER TABLE "projects" ADD COLUMN "import_client_id" TEXT;
ALTER TABLE "ai_suggestions" ADD COLUMN "deleted_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "projects_owner_id_import_client_id_key" ON "projects"("owner_id", "import_client_id");
CREATE INDEX "ai_suggestions_deleted_at_idx" ON "ai_suggestions"("deleted_at");

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "nodes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "edges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_suggestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "validation_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hypothesis_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "node_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "exports" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "ideamap_users_owner_policy" ON "users"
  USING ("external_subject_id" = current_setting('ideamap.external_subject_id', true));

CREATE POLICY "ideamap_projects_owner_policy" ON "projects"
  USING (
    EXISTS (
      SELECT 1 FROM "users"
      WHERE "users"."id" = "projects"."owner_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_maps_owner_policy" ON "maps"
  USING (
    EXISTS (
      SELECT 1 FROM "projects"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "projects"."id" = "maps"."project_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_nodes_owner_policy" ON "nodes"
  USING (
    EXISTS (
      SELECT 1 FROM "maps"
      JOIN "projects" ON "projects"."id" = "maps"."project_id"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "maps"."id" = "nodes"."map_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_edges_owner_policy" ON "edges"
  USING (
    EXISTS (
      SELECT 1 FROM "maps"
      JOIN "projects" ON "projects"."id" = "maps"."project_id"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "maps"."id" = "edges"."map_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_ai_suggestions_owner_policy" ON "ai_suggestions"
  USING (
    EXISTS (
      SELECT 1 FROM "maps"
      JOIN "projects" ON "projects"."id" = "maps"."project_id"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "maps"."id" = "ai_suggestions"."map_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_validation_logs_owner_policy" ON "validation_logs"
  USING (
    EXISTS (
      SELECT 1 FROM "maps"
      JOIN "projects" ON "projects"."id" = "maps"."project_id"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "maps"."id" = "validation_logs"."map_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_hypothesis_snapshots_owner_policy" ON "hypothesis_snapshots"
  USING (
    EXISTS (
      SELECT 1 FROM "maps"
      JOIN "projects" ON "projects"."id" = "maps"."project_id"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "maps"."id" = "hypothesis_snapshots"."map_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_node_comments_owner_policy" ON "node_comments"
  USING (
    EXISTS (
      SELECT 1 FROM "nodes"
      JOIN "maps" ON "maps"."id" = "nodes"."map_id"
      JOIN "projects" ON "projects"."id" = "maps"."project_id"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "nodes"."id" = "node_comments"."node_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );

CREATE POLICY "ideamap_exports_owner_policy" ON "exports"
  USING (
    EXISTS (
      SELECT 1 FROM "projects"
      JOIN "users" ON "users"."id" = "projects"."owner_id"
      WHERE "projects"."id" = "exports"."project_id"
        AND "users"."external_subject_id" = current_setting('ideamap.external_subject_id', true)
    )
  );
