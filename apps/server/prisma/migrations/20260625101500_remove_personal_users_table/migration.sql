PRAGMA foreign_keys=OFF;

CREATE TABLE "new_projects" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "import_client_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "deleted_at" DATETIME
);

INSERT INTO "new_projects" ("id", "import_client_id", "title", "description", "created_at", "updated_at", "deleted_at")
SELECT "id", "import_client_id", "title", "description", "created_at", "updated_at", "deleted_at"
FROM "projects";

DROP TABLE "projects";

ALTER TABLE "new_projects" RENAME TO "projects";

CREATE INDEX "projects_import_client_id_idx" ON "projects"("import_client_id");

CREATE INDEX "projects_updated_at_idx" ON "projects"("updated_at");

CREATE INDEX "projects_deleted_at_idx" ON "projects"("deleted_at");

DROP TABLE IF EXISTS "users";

PRAGMA foreign_keys=ON;
