PRAGMA foreign_keys=OFF;

CREATE TABLE "new_maps" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "import_client_id" TEXT,
    "title" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'DIVERGENCE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "viewport_json" JSONB,
    "selected_node_id" TEXT,
    "selected_prompt_action_id" TEXT NOT NULL DEFAULT 'customer_profile',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME
);

INSERT INTO "new_maps" (
    "id",
    "import_client_id",
    "title",
    "mode",
    "revision",
    "viewport_json",
    "selected_node_id",
    "selected_prompt_action_id",
    "created_at",
    "updated_at",
    "deleted_at"
)
SELECT
    "maps"."id",
    "projects"."import_client_id",
    "maps"."title",
    "maps"."mode",
    "maps"."revision",
    "maps"."viewport_json",
    "maps"."selected_node_id",
    "maps"."selected_prompt_action_id",
    "maps"."created_at",
    "maps"."updated_at",
    "maps"."deleted_at"
FROM "maps"
LEFT JOIN "projects" ON "projects"."id" = "maps"."project_id";

DROP TABLE "maps";
ALTER TABLE "new_maps" RENAME TO "maps";

CREATE INDEX "maps_import_client_id_idx" ON "maps"("import_client_id");
CREATE INDEX "maps_updated_at_idx" ON "maps"("updated_at");
CREATE INDEX "maps_deleted_at_idx" ON "maps"("deleted_at");

DROP TABLE IF EXISTS "projects";

PRAGMA foreign_keys=ON;
