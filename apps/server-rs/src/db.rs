use crate::models::{
    to_persistence_document, validate_draft, ImportLocalDraftRequest, LocalIdeaMapDraft,
    MapSummary, PersistedComment, PersistedEdge, PersistedMap, PersistedMapDocument, PersistedNode,
    PersistenceMapDocumentDraft,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use uuid::Uuid;

/// Save receipts only need to outlive a client's retry of its latest PUT; older ones are pruned so
/// the table does not grow with every autosave. Only receipts of saves that carried an expected
/// revision are pruned: such a retry falls back to the revision check and gets a conflict, never an
/// overwrite. A revisionless save has no other guard, so its receipt is kept.
const SAVE_RECEIPTS_PER_MAP: i64 = 100;

#[derive(Debug, Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

#[derive(Debug)]
pub enum SaveResult {
    Ok(Box<PersistedMapDocument>),
    Replayed { map_id: String, revision: i64 },
    Conflict,
    NotFound,
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    use serde_json::json;

    fn draft(title: &str) -> LocalIdeaMapDraft {
        serde_json::from_value(json!({
            "version": 1, "hasStarted": true, "theme": title,
            "nodes": [{"id": "root", "label": title, "position": {"left": "50%", "top": "10%"}, "createdBy": "user"}],
            "connections": [], "nodeComments": [{"id": "comment-1", "nodeId": "root", "body": "本文", "commenterLabel": "自分", "createdAtLabel": "2020-01-01T00:00:00Z", "scope": "local_note"}],
            "selectedNodeId": "root", "selectedPromptActionId": "customer_profile"
        })).unwrap()
    }

    #[test]
    fn saves_preserve_existing_comment_identity_and_creation_time() {
        let db = Db::open("file::memory:", false).unwrap();
        let map = db.create_map("test", "theme").unwrap();
        let SaveResult::Ok(first) = db
            .save_map("test", &map.id, &draft("first"), Some(1))
            .unwrap()
        else {
            panic!("save failed")
        };
        db.lock()
            .unwrap()
            .execute(
                "UPDATE node_comments SET created_at = '2020-01-01T00:00:00Z'",
                [],
            )
            .unwrap();
        let SaveResult::Ok(second) = db
            .save_map("test", &map.id, &draft("moved"), Some(2))
            .unwrap()
        else {
            panic!("save failed")
        };
        assert_eq!(second.node_comments[0].id, first.node_comments[0].id);
        assert_eq!(second.node_comments[0].created_at, "2020-01-01T00:00:00Z");
    }

    #[test]
    fn concurrent_save_responses_belong_to_their_own_writes() {
        let db = Db::open("file::memory:", false).unwrap();
        let map = db.create_map("test", "theme").unwrap();
        let barrier = Arc::new(std::sync::Barrier::new(8));
        let handles: Vec<_> = (0..8)
            .map(|worker| {
                let db = db.clone();
                let map_id = map.id.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    for step in 0..50 {
                        let title = format!("writer-{worker}-{step}");
                        let SaveResult::Ok(saved) =
                            db.save_map("test", &map_id, &draft(&title), None).unwrap()
                        else {
                            panic!("save failed")
                        };
                        assert_eq!(saved.map.summary.title, title);
                        assert_eq!(saved.nodes[0].label, title);
                    }
                })
            })
            .collect();
        for handle in handles {
            handle.join().unwrap();
        }
    }

    #[test]
    fn put_receipts_survive_restart_and_do_not_overwrite_intervening_edits() {
        let directory = tempfile::tempdir().unwrap();
        let url = format!("file:{}", directory.path().join("test.db").display());
        let db = Db::open(&url, false).unwrap();
        let map = db.create_map("test", "theme").unwrap();
        let request_id = Uuid::new_v4().to_string();
        assert!(matches!(
            db.save_map_idempotent("test", &map.id, &draft("first"), Some(1), Some(&request_id))
                .unwrap(),
            SaveResult::Ok(_)
        ));
        drop(db);
        let db = Db::open(&url, false).unwrap();
        assert!(matches!(
            db.save_map("test", &map.id, &draft("external"), Some(2))
                .unwrap(),
            SaveResult::Ok(_)
        ));
        assert!(matches!(
            db.save_map_idempotent("test", &map.id, &draft("first"), Some(1), Some(&request_id))
                .unwrap(),
            SaveResult::Replayed { revision: 2, .. }
        ));
        assert!(matches!(
            db.save_map_idempotent(
                "test",
                &map.id,
                &draft("different"),
                Some(1),
                Some(&request_id)
            )
            .unwrap(),
            SaveResult::Conflict
        ));
        assert_eq!(
            db.get_map("test", &map.id)
                .unwrap()
                .unwrap()
                .map
                .summary
                .title,
            "external"
        );
    }

    #[test]
    fn put_receipts_are_bounded_per_map_and_recent_ones_still_replay() {
        let db = Db::open("file::memory:", false).unwrap();
        let map = db.create_map("test", "theme").unwrap();
        let saves = SAVE_RECEIPTS_PER_MAP + 20;
        let mut request_ids = Vec::new();
        for revision in 1..=saves {
            let request_id = Uuid::new_v4().to_string();
            let title = format!("save-{revision}");
            assert!(matches!(
                db.save_map_idempotent(
                    "test",
                    &map.id,
                    &draft(&title),
                    Some(revision),
                    Some(&request_id)
                )
                .unwrap(),
                SaveResult::Ok(_)
            ));
            request_ids.push((request_id, title, revision));
        }
        let receipts: i64 = db
            .lock()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM map_save_receipts WHERE map_id = ?1",
                [&map.id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(receipts, SAVE_RECEIPTS_PER_MAP);
        // The latest attempt (the one a client may still be retrying) replays.
        let (request_id, title, revision) = request_ids.last().unwrap();
        assert!(matches!(
            db.save_map_idempotent("test", &map.id, &draft(title), Some(*revision), Some(request_id))
                .unwrap(),
            SaveResult::Replayed { revision, .. } if revision == saves + 1
        ));
        // A pruned receipt falls back to the revision check, so it can never overwrite newer data.
        let (request_id, title, revision) = request_ids.first().unwrap();
        assert!(matches!(
            db.save_map_idempotent(
                "test",
                &map.id,
                &draft(title),
                Some(*revision),
                Some(request_id)
            )
            .unwrap(),
            SaveResult::Conflict
        ));
    }

    #[test]
    fn revisionless_put_receipts_are_never_pruned() {
        // Without expected_revision nothing but the receipt stops a delayed retry, so pruning it
        // would let that retry overwrite every save made since.
        let db = Db::open("file::memory:", false).unwrap();
        let map = db.create_map("test", "theme").unwrap();
        let request_id = Uuid::new_v4().to_string();
        assert!(matches!(
            db.save_map_idempotent("test", &map.id, &draft("stale"), None, Some(&request_id))
                .unwrap(),
            SaveResult::Ok(_)
        ));
        for revision in 2..=SAVE_RECEIPTS_PER_MAP + 20 {
            let later = Uuid::new_v4().to_string();
            assert!(matches!(
                db.save_map_idempotent(
                    "test",
                    &map.id,
                    &draft("newer"),
                    Some(revision),
                    Some(&later)
                )
                .unwrap(),
                SaveResult::Ok(_)
            ));
        }
        assert!(matches!(
            db.save_map_idempotent("test", &map.id, &draft("stale"), None, Some(&request_id))
                .unwrap(),
            SaveResult::Replayed { revision: 2, .. }
        ));
        assert_eq!(
            db.get_map("test", &map.id)
                .unwrap()
                .unwrap()
                .map
                .summary
                .title,
            "newer"
        );
    }

    #[test]
    fn parent_links_follow_the_draft_whatever_the_node_order() {
        fn tree(nodes: &[(&str, Option<&str>)]) -> LocalIdeaMapDraft {
            let nodes: Vec<_> = nodes
                .iter()
                .map(|(id, parent)| {
                    let mut node =
                        json!({"id": id, "label": id, "position": {}, "createdBy": "user"});
                    if let Some(parent) = parent {
                        node["parentId"] = json!(parent);
                    }
                    node
                })
                .collect();
            serde_json::from_value(json!({
                "version": 1, "hasStarted": true, "theme": "tree", "nodes": nodes,
                "connections": [], "nodeComments": [],
                "selectedNodeId": "a", "selectedPromptActionId": "customer_profile"
            }))
            .unwrap()
        }
        fn links(document: &PersistedMapDocument) -> Vec<(String, Option<String>)> {
            let local = |id: &String| {
                document
                    .nodes
                    .iter()
                    .find(|node| &node.id == id)
                    .and_then(|node| node.local_id.clone())
                    .unwrap()
            };
            let mut links: Vec<_> = document
                .nodes
                .iter()
                .map(|node| (local(&node.id), node.parent_id.as_ref().map(local)))
                .collect();
            links.sort();
            links
        }
        let expected = |draft: &LocalIdeaMapDraft| {
            let mut links: Vec<_> = draft
                .nodes
                .iter()
                .map(|node| (node.id.clone(), node.parent_id.clone()))
                .collect();
            links.sort();
            links
        };
        let db = Db::open("file::memory:", false).unwrap();
        let map = db.create_map("test", "theme").unwrap();
        let steps = [
            // Children listed before their parents.
            tree(&[("c", Some("b")), ("b", Some("a")), ("a", None)]),
            // Stored nodes re-parented under new nodes that appear later in the draft.
            tree(&[
                ("a", None),
                ("c", Some("x")),
                ("b", Some("c")),
                ("x", Some("a")),
            ]),
            // A stored parent removed; its child moves to the root.
            tree(&[("a", None), ("b", Some("a")), ("c", Some("a"))]),
        ];
        for draft in &steps {
            let SaveResult::Ok(saved) = db.save_map("test", &map.id, draft, None).unwrap() else {
                panic!("save failed")
            };
            assert_eq!(links(&saved), expected(draft));
            let (id, _) = db
                .import_local_draft(
                    "test",
                    &ImportLocalDraftRequest {
                        draft: draft.clone(),
                        import_id: None,
                    },
                )
                .unwrap();
            assert_eq!(
                links(&db.get_map("test", &id).unwrap().unwrap()),
                expected(draft)
            );
        }
    }

    #[test]
    fn imports_round_trip_comment_timestamps_and_store_canonical_coordinates() {
        let db = Db::open("file::memory:", false).unwrap();
        let mut source = draft("backup");
        // A legacy "px" coordinate is read as the same number of percent (contracts/node_position_cases.json).
        source.nodes[0].position.left = crate::models::CanvasPercent::parse("100px");
        source.node_comments[0].created_at = Some("2019-03-04T05:06:07Z".to_string());
        source.node_comments[0].created_at_label = "過去のメモ".to_string();
        let (id, _) = db
            .import_local_draft(
                "test",
                &ImportLocalDraftRequest {
                    draft: source,
                    import_id: None,
                },
            )
            .unwrap();
        let saved = db.get_map("test", &id).unwrap().unwrap();
        assert_eq!(saved.node_comments[0].created_at, "2019-03-04T05:06:07Z");
        assert_eq!(
            saved.node_comments[0].created_at_label.as_deref(),
            Some("過去のメモ")
        );
        assert_ne!(
            saved.node_comments[0].created_at,
            saved.node_comments[0].updated_at
        );
        assert_eq!(
            saved.nodes[0].rich_content_json.as_ref().unwrap()["position"]["left"],
            "100%"
        );
        assert_eq!(saved.nodes[0].position_x, 100.0);
    }
}

impl Db {
    pub fn open(database_url: &str, desktop_mode: bool) -> Result<Self, String> {
        let path = sqlite_path(database_url, desktop_mode)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let conn = Connection::open(path).map_err(|error| error.to_string())?;
        conn.pragma_update(None, "foreign_keys", "ON")
            .map_err(|error| error.to_string())?;
        conn.pragma_update(None, "busy_timeout", 5000)
            .map_err(|error| error.to_string())?;
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(|error| error.to_string())?;
        ensure_schema(&conn).map_err(|error| error.to_string())?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn list_maps(&self, _subject: &str) -> Result<Vec<MapSummary>, String> {
        let conn = self.lock()?;
        let mut stmt = conn.prepare(
            r#"SELECT id, title, selected_node_id, selected_prompt_action_id, revision, created_at, updated_at, import_client_id
               FROM maps WHERE deleted_at IS NULL ORDER BY updated_at DESC"#,
        ).map_err(|error| error.to_string())?;
        let rows = stmt
            .query_map([], map_summary_row)
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())
    }

    pub fn create_map(&self, _subject: &str, title: &str) -> Result<MapSummary, String> {
        let id = Uuid::new_v4().to_string();
        let now = now();
        let conn = self.lock()?;
        conn.execute(
            r#"INSERT INTO maps (id, title, revision, selected_prompt_action_id, created_at, updated_at)
               VALUES (?1, ?2, 1, ?3, ?4, ?4)"#,
            params![id, title.trim(), crate::models::DEFAULT_PROMPT_ACTION, now],
        ).map_err(|error| error.to_string())?;
        self.map_summary_locked(&conn, &id)
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "created map missing".to_string())
    }

    pub fn get_map(
        &self,
        _subject: &str,
        map_id: &str,
    ) -> Result<Option<PersistedMapDocument>, String> {
        let conn = self.lock()?;
        load_map_document(&conn, map_id).map_err(|error| error.to_string())
    }

    pub fn save_map(
        &self,
        _subject: &str,
        map_id: &str,
        draft: &LocalIdeaMapDraft,
        expected_revision: Option<i64>,
    ) -> Result<SaveResult, String> {
        self.save_map_idempotent(_subject, map_id, draft, expected_revision, None)
    }

    pub fn save_map_idempotent(
        &self,
        _subject: &str,
        map_id: &str,
        draft: &LocalIdeaMapDraft,
        expected_revision: Option<i64>,
        request_id: Option<&str>,
    ) -> Result<SaveResult, String> {
        validate_draft(draft)?;
        if let Some(id) = request_id {
            Uuid::parse_str(id).map_err(|_| "invalid request id")?;
        }
        let payload =
            serde_json::to_vec(&(draft, expected_revision)).map_err(|_| "invalid save JSON")?;
        let fingerprint = format!("{:x}", Sha256::digest(&payload));
        let document = to_persistence_document(draft);
        let mut conn = self.lock()?;
        let changed = {
            let existing = self
                .map_summary_locked(&conn, map_id)
                .map_err(|error| error.to_string())?;
            let Some(existing) = existing else {
                return Ok(SaveResult::NotFound);
            };
            if let Some(id) = request_id {
                let receipt: Option<(String, i64)> = conn.query_row(
                    "SELECT fingerprint, revision FROM map_save_receipts WHERE map_id = ?1 AND request_id = ?2",
                    params![map_id, id], |row| Ok((row.get(0)?, row.get(1)?)),
                ).optional().map_err(|error| error.to_string())?;
                if let Some((saved_fingerprint, revision)) = receipt {
                    return Ok(if saved_fingerprint == fingerprint {
                        SaveResult::Replayed {
                            map_id: map_id.to_string(),
                            revision,
                        }
                    } else {
                        SaveResult::Conflict
                    });
                }
            }
            if expected_revision.is_some_and(|revision| revision != existing.revision) {
                return Ok(SaveResult::Conflict);
            }

            let tx = conn.transaction().map_err(|error| error.to_string())?;
            let changed = save_map_tx(&tx, map_id, existing.revision, &document)
                .map_err(|error| error.to_string())?;
            if changed {
                if let Some(id) = request_id {
                    tx.execute("INSERT INTO map_save_receipts (map_id, request_id, fingerprint, revision, revision_guarded) VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![map_id, id, fingerprint, existing.revision + 1, expected_revision.is_some()]).map_err(|error| error.to_string())?;
                    tx.execute(
                        "DELETE FROM map_save_receipts WHERE map_id = ?1 AND revision_guarded = 1 AND revision <= ?2",
                        params![map_id, existing.revision + 1 - SAVE_RECEIPTS_PER_MAP],
                    )
                    .map_err(|error| error.to_string())?;
                }
            }
            tx.commit().map_err(|error| error.to_string())?;
            changed
        };
        if !changed {
            return Ok(SaveResult::Conflict);
        }
        match load_map_document(&conn, map_id).map_err(|error| error.to_string())? {
            Some(document) => Ok(SaveResult::Ok(Box::new(document))),
            None => Ok(SaveResult::NotFound),
        }
    }

    pub fn delete_map(&self, _subject: &str, map_id: &str) -> Result<bool, String> {
        let mut conn = self.lock()?;
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM maps WHERE id = ?1 AND deleted_at IS NULL",
                [map_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if exists.is_none() {
            return Ok(false);
        }
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let deleted_at = now();
        tx.execute("UPDATE node_comments SET deleted_at = ?1, updated_at = ?1 WHERE node_id IN (SELECT id FROM nodes WHERE map_id = ?2)", params![deleted_at, map_id]).map_err(|error| error.to_string())?;
        tx.execute(
            "UPDATE edges SET deleted_at = ?1, updated_at = ?1 WHERE map_id = ?2",
            params![deleted_at, map_id],
        )
        .map_err(|error| error.to_string())?;
        tx.execute(
            "UPDATE nodes SET deleted_at = ?1, updated_at = ?1 WHERE map_id = ?2",
            params![deleted_at, map_id],
        )
        .map_err(|error| error.to_string())?;
        tx.execute(
            "UPDATE maps SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![deleted_at, map_id],
        )
        .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(true)
    }

    pub fn delete_account_data(&self, _subject: &str) -> Result<(), String> {
        let conn = self.lock()?;
        conn.execute("DELETE FROM maps", [])
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn import_local_draft(
        &self,
        _subject: &str,
        input: &ImportLocalDraftRequest,
    ) -> Result<(String, i64), String> {
        validate_draft(&input.draft)?;
        let document = to_persistence_document(&input.draft);
        let mut conn = self.lock()?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        if let Some(import_id) = input.import_id.as_deref() {
            let existing: Option<(String, i64)> = tx.query_row(
                "SELECT id, revision FROM maps WHERE import_client_id = ?1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1",
                [import_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).optional().map_err(|error| error.to_string())?;
            if let Some(existing) = existing {
                tx.commit().map_err(|error| error.to_string())?;
                return Ok(existing);
            }
        }

        let map_id = Uuid::new_v4().to_string();
        let revision = import_map_tx(&tx, &map_id, input.import_id.as_deref(), &document)
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok((map_id, revision))
    }

    pub fn export_markdown(&self, subject: &str, map_id: &str) -> Result<Option<String>, String> {
        Ok(self
            .get_map(subject, map_id)?
            .map(|document| build_map_markdown(&document)))
    }

    fn map_summary_locked(
        &self,
        conn: &Connection,
        map_id: &str,
    ) -> Result<Option<MapSummary>, rusqlite::Error> {
        conn.query_row(
            r#"SELECT id, title, selected_node_id, selected_prompt_action_id, revision, created_at, updated_at, import_client_id
               FROM maps WHERE id = ?1 AND deleted_at IS NULL"#,
            [map_id],
            map_summary_row,
        ).optional()
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn
            .lock()
            .map_err(|_| "database lock poisoned".to_string())
    }
}

fn sqlite_path(database_url: &str, desktop_mode: bool) -> Result<PathBuf, String> {
    if !database_url.starts_with("file:") {
        return Err(
            "SQLite personal persistence requires DATABASE_URL to use a file: URL.".to_string(),
        );
    }
    let raw = &database_url["file:".len()..];
    if raw == ":memory:" {
        return Ok(PathBuf::from(":memory:"));
    }
    let path = Path::new(raw);
    if path.is_absolute() {
        return Ok(path.to_path_buf());
    }
    if desktop_mode {
        return Err(
            "Desktop persistence requires DATABASE_URL to point at the OS user data directory."
                .to_string(),
        );
    }
    Ok(PathBuf::from(raw))
}

fn ensure_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS "_mybrain_migrations" (
            "name" TEXT NOT NULL PRIMARY KEY,
            "applied_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS "maps" (
            "id" TEXT NOT NULL PRIMARY KEY,
            "import_client_id" TEXT,
            "title" TEXT NOT NULL,
            "revision" INTEGER NOT NULL DEFAULT 1,
            "viewport_json" TEXT,
            "selected_node_id" TEXT,
            "selected_prompt_action_id" TEXT NOT NULL DEFAULT 'customer_profile',
            "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "deleted_at" DATETIME
        );
        CREATE TABLE IF NOT EXISTS "nodes" (
            "id" TEXT NOT NULL PRIMARY KEY,
            "map_id" TEXT NOT NULL,
            "local_id" TEXT,
            "parent_id" TEXT,
            "label" TEXT NOT NULL,
            "type" TEXT NOT NULL,
            "description" TEXT NOT NULL DEFAULT '',
            "rich_content_json" TEXT,
            "position_x" REAL NOT NULL DEFAULT 0,
            "position_y" REAL NOT NULL DEFAULT 0,
            "collapsed" BOOLEAN NOT NULL DEFAULT false,
            "created_by" TEXT NOT NULL DEFAULT 'USER',
            "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "deleted_at" DATETIME,
            FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE,
            FOREIGN KEY ("parent_id") REFERENCES "nodes" ("id") ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS "edges" (
            "id" TEXT NOT NULL PRIMARY KEY,
            "map_id" TEXT NOT NULL,
            "local_id" TEXT,
            "source_node_id" TEXT NOT NULL,
            "target_node_id" TEXT NOT NULL,
            "type" TEXT NOT NULL,
            "state" TEXT NOT NULL DEFAULT 'CONFIRMED',
            "created_by" TEXT NOT NULL DEFAULT 'USER',
            "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "deleted_at" DATETIME,
            FOREIGN KEY ("map_id") REFERENCES "maps" ("id") ON DELETE CASCADE,
            FOREIGN KEY ("source_node_id") REFERENCES "nodes" ("id") ON DELETE CASCADE,
            FOREIGN KEY ("target_node_id") REFERENCES "nodes" ("id") ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS "node_comments" (
            "id" TEXT NOT NULL PRIMARY KEY,
            "node_id" TEXT NOT NULL,
            "local_id" TEXT,
            "body" TEXT NOT NULL,
            "commenter_label" TEXT,
            "scope" TEXT,
            "created_by" TEXT NOT NULL DEFAULT 'USER',
            "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "deleted_at" DATETIME,
            FOREIGN KEY ("node_id") REFERENCES "nodes" ("id") ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS "maps_import_client_id_idx" ON "maps"("import_client_id");
        CREATE INDEX IF NOT EXISTS "maps_updated_at_idx" ON "maps"("updated_at");
        CREATE INDEX IF NOT EXISTS "maps_deleted_at_idx" ON "maps"("deleted_at");
        CREATE INDEX IF NOT EXISTS "nodes_map_id_idx" ON "nodes"("map_id");
        CREATE UNIQUE INDEX IF NOT EXISTS "nodes_map_id_local_id_key" ON "nodes"("map_id", "local_id");
        CREATE INDEX IF NOT EXISTS "nodes_map_id_parent_id_idx" ON "nodes"("map_id", "parent_id");
        CREATE INDEX IF NOT EXISTS "nodes_deleted_at_idx" ON "nodes"("deleted_at");
        CREATE INDEX IF NOT EXISTS "edges_map_id_idx" ON "edges"("map_id");
        CREATE UNIQUE INDEX IF NOT EXISTS "edges_map_id_local_id_key" ON "edges"("map_id", "local_id");
        CREATE INDEX IF NOT EXISTS "edges_map_id_source_node_id_idx" ON "edges"("map_id", "source_node_id");
        CREATE INDEX IF NOT EXISTS "edges_map_id_target_node_id_idx" ON "edges"("map_id", "target_node_id");
        CREATE INDEX IF NOT EXISTS "edges_source_node_id_idx" ON "edges"("source_node_id");
        CREATE INDEX IF NOT EXISTS "edges_target_node_id_idx" ON "edges"("target_node_id");
        CREATE INDEX IF NOT EXISTS "edges_deleted_at_idx" ON "edges"("deleted_at");
        CREATE INDEX IF NOT EXISTS "node_comments_node_id_idx" ON "node_comments"("node_id");
        CREATE UNIQUE INDEX IF NOT EXISTS "node_comments_node_id_local_id_key" ON "node_comments"("node_id", "local_id");
        CREATE INDEX IF NOT EXISTS "node_comments_deleted_at_idx" ON "node_comments"("deleted_at");
        INSERT OR IGNORE INTO "_mybrain_migrations" ("name") VALUES ('rust_final_schema');
        CREATE TABLE IF NOT EXISTS map_save_receipts (
            map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
            request_id TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            revision INTEGER NOT NULL,
            PRIMARY KEY (map_id, request_id)
        );
        "#,
    )?;
    if !conn
        .prepare(
            "SELECT 1 FROM pragma_table_info('node_comments') WHERE name = 'created_at_label'",
        )?
        .exists([])?
    {
        conn.execute(
            "ALTER TABLE node_comments ADD COLUMN created_at_label TEXT",
            [],
        )?;
    }
    // Receipts written before this column existed may be revisionless, so they default to kept.
    if !conn
        .prepare(
            "SELECT 1 FROM pragma_table_info('map_save_receipts') WHERE name = 'revision_guarded'",
        )?
        .exists([])?
    {
        conn.execute(
            "ALTER TABLE map_save_receipts ADD COLUMN revision_guarded INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    drop_legacy_mode_column(conn)
}

/// Drops the legacy thinking-mode `mode` column from existing local SQLite
/// databases. Idempotent: new databases never have the column, and the
/// `PRAGMA table_info` check skips the `ALTER TABLE` when it is already gone.
/// SQLite 3.35+ supports `DROP COLUMN`; the bundled rusqlite build is newer.
fn drop_legacy_mode_column(conn: &Connection) -> rusqlite::Result<()> {
    let has_mode_column = conn
        .prepare(r#"SELECT 1 FROM pragma_table_info('maps') WHERE name = 'mode'"#)?
        .exists([])?;
    if has_mode_column {
        conn.execute_batch(r#"ALTER TABLE "maps" DROP COLUMN "mode";"#)?;
    }
    Ok(())
}

fn map_summary_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MapSummary> {
    Ok(MapSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        selected_node_id: row.get(2)?,
        selected_prompt_action_id: row.get(3)?,
        revision: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
        import_client_id: row.get(7)?,
    })
}

fn load_map_document(
    conn: &Connection,
    map_id: &str,
) -> rusqlite::Result<Option<PersistedMapDocument>> {
    let map = conn.query_row(
        r#"SELECT id, title, selected_node_id, selected_prompt_action_id, revision, created_at, updated_at, viewport_json, import_client_id
           FROM maps WHERE id = ?1 AND deleted_at IS NULL"#,
        [map_id],
        |row| {
            Ok(PersistedMap {
                summary: MapSummary {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    selected_node_id: row.get(2)?,
                    selected_prompt_action_id: row.get(3)?,
                    revision: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                    import_client_id: row.get(8)?,
                },
                viewport_json: json_column(row.get::<_, Option<String>>(7)?),
            })
        },
    ).optional()?;
    let Some(map) = map else {
        return Ok(None);
    };

    let nodes = query_nodes(conn, map_id)?;
    let edges = query_edges(conn, map_id)?;
    let node_comments = query_comments(conn, map_id)?;
    Ok(Some(PersistedMapDocument {
        map,
        nodes,
        edges,
        node_comments,
    }))
}

fn query_nodes(conn: &Connection, map_id: &str) -> rusqlite::Result<Vec<PersistedNode>> {
    let mut stmt = conn.prepare(
        r#"SELECT id, local_id, parent_id, label, type, description, rich_content_json,
                  position_x, position_y, collapsed, created_by, created_at, updated_at
           FROM nodes WHERE map_id = ?1 AND deleted_at IS NULL ORDER BY created_at ASC"#,
    )?;
    let rows = stmt.query_map([map_id], |row| {
        Ok(PersistedNode {
            id: row.get(0)?,
            local_id: row.get(1)?,
            parent_id: row.get(2)?,
            label: row.get(3)?,
            r#type: row.get(4)?,
            description: row.get(5)?,
            rich_content_json: json_column(row.get::<_, Option<String>>(6)?),
            position_x: row.get(7)?,
            position_y: row.get(8)?,
            collapsed: row.get(9)?,
            created_by: row.get(10)?,
            created_at: row.get(11)?,
            updated_at: row.get(12)?,
        })
    })?;
    rows.collect()
}

fn query_edges(conn: &Connection, map_id: &str) -> rusqlite::Result<Vec<PersistedEdge>> {
    let mut stmt = conn.prepare(
        r#"SELECT id, local_id, source_node_id, target_node_id, type, state, created_by
           FROM edges WHERE map_id = ?1 AND deleted_at IS NULL ORDER BY created_at ASC"#,
    )?;
    let rows = stmt.query_map([map_id], |row| {
        Ok(PersistedEdge {
            id: row.get(0)?,
            local_id: row.get(1)?,
            source_node_id: row.get(2)?,
            target_node_id: row.get(3)?,
            r#type: row.get(4)?,
            state: row.get(5)?,
            created_by: row.get(6)?,
        })
    })?;
    rows.collect()
}

fn query_comments(conn: &Connection, map_id: &str) -> rusqlite::Result<Vec<PersistedComment>> {
    let mut stmt = conn.prepare(
        r#"SELECT node_comments.id, node_comments.local_id, node_comments.node_id, node_comments.body,
                  node_comments.commenter_label, node_comments.scope, node_comments.created_by,
                  node_comments.created_at, node_comments.updated_at, node_comments.created_at_label
           FROM node_comments
           JOIN nodes ON nodes.id = node_comments.node_id
           WHERE node_comments.deleted_at IS NULL AND nodes.map_id = ?1
           ORDER BY node_comments.created_at ASC"#,
    )?;
    let rows = stmt.query_map([map_id], |row| {
        Ok(PersistedComment {
            id: row.get(0)?,
            local_id: row.get(1)?,
            node_id: row.get(2)?,
            body: row.get(3)?,
            commenter_label: row.get(4)?,
            scope: row.get(5)?,
            created_by: row.get(6)?,
            created_at: row.get(7)?,
            updated_at: row.get(8)?,
            created_at_label: row.get(9)?,
        })
    })?;
    rows.collect()
}

fn save_map_tx(
    tx: &Transaction<'_>,
    map_id: &str,
    expected_revision: i64,
    document: &PersistenceMapDocumentDraft,
) -> rusqlite::Result<bool> {
    let now = now();
    let changed = tx.execute(
        r#"UPDATE maps SET title = ?1, selected_node_id = NULL, selected_prompt_action_id = ?2,
           viewport_json = NULL, revision = revision + 1, updated_at = ?3
           WHERE id = ?4 AND deleted_at IS NULL AND revision = ?5"#,
        params![
            document.title,
            document.selected_prompt_action_id,
            now,
            map_id,
            expected_revision
        ],
    )?;
    if changed == 0 {
        return Ok(false);
    }

    let existing_ids = existing_node_ids(tx, map_id)?;
    let mut node_ids = HashMap::new();
    for node in &document.nodes {
        node_ids.insert(
            node.local_id.clone(),
            existing_ids
                .get(&node.local_id)
                .cloned()
                .unwrap_or_else(|| Uuid::new_v4().to_string()),
        );
    }

    delete_removed_comments(tx, map_id, document)?;
    tx.execute("DELETE FROM edges WHERE map_id = ?1", [map_id])?;
    upsert_nodes(tx, map_id, document, &node_ids, &existing_ids)?;
    delete_removed_nodes(tx, map_id, &node_ids)?;
    if let Some(selected) = node_ids.get(&document.selected_node_local_id) {
        tx.execute(
            "UPDATE maps SET selected_node_id = ?1 WHERE id = ?2",
            params![selected, map_id],
        )?;
    }
    insert_edges(tx, map_id, document, &node_ids)?;
    insert_comments(tx, document, &node_ids)?;
    Ok(true)
}

fn import_map_tx(
    tx: &Transaction<'_>,
    map_id: &str,
    import_id: Option<&str>,
    document: &PersistenceMapDocumentDraft,
) -> rusqlite::Result<i64> {
    let now = now();
    tx.execute(
        r#"INSERT INTO maps (id, import_client_id, title, selected_prompt_action_id, revision, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)"#,
        params![map_id, import_id, document.title, document.selected_prompt_action_id, now],
    )?;
    let node_ids = document
        .nodes
        .iter()
        .map(|node| (node.local_id.clone(), Uuid::new_v4().to_string()))
        .collect::<HashMap<_, _>>();
    upsert_nodes(tx, map_id, document, &node_ids, &HashMap::new())?;
    if let Some(selected) = node_ids.get(&document.selected_node_local_id) {
        tx.execute(
            "UPDATE maps SET selected_node_id = ?1 WHERE id = ?2",
            params![selected, map_id],
        )?;
    }
    insert_edges(tx, map_id, document, &node_ids)?;
    insert_comments(tx, document, &node_ids)?;
    Ok(1)
}

fn existing_node_ids(
    tx: &Transaction<'_>,
    map_id: &str,
) -> rusqlite::Result<HashMap<String, String>> {
    let mut stmt =
        tx.prepare("SELECT local_id, id FROM nodes WHERE map_id = ?1 AND local_id IS NOT NULL")?;
    let rows = stmt.query_map([map_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    rows.collect()
}

/// Writes every draft node and its parent link. `stored` maps the local ids of node rows already in
/// the map to their ids. A parent that is stored, or written earlier in this loop, is linked in the
/// same statement (its row already exists for the foreign key); a parent that appears later in the
/// draft is linked once every node is written. The result equals writing all nodes with no parent
/// and then linking each one, with half the row writes.
fn upsert_nodes(
    tx: &Transaction<'_>,
    map_id: &str,
    document: &PersistenceMapDocumentDraft,
    node_ids: &HashMap<String, String>,
    stored: &HashMap<String, String>,
) -> rusqlite::Result<()> {
    let now = now();
    let mut statement = tx.prepare(
        r#"INSERT INTO nodes (id, map_id, local_id, parent_id, label, type, description, rich_content_json,
                                  position_x, position_y, collapsed, created_by, created_at, updated_at, deleted_at)
               VALUES (?1, ?2, ?3, ?13, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, NULL)
               ON CONFLICT(id) DO UPDATE SET local_id = excluded.local_id, parent_id = excluded.parent_id, label = excluded.label,
                 type = excluded.type, description = excluded.description,
                 rich_content_json = excluded.rich_content_json, position_x = excluded.position_x, position_y = excluded.position_y,
                 collapsed = excluded.collapsed,
                 created_by = excluded.created_by, updated_at = excluded.updated_at, deleted_at = NULL"#,
    )?;
    let mut written = HashSet::with_capacity(document.nodes.len());
    let mut deferred_links = Vec::new();
    for node in &document.nodes {
        let id = required_node_id(node_ids, &node.local_id)?;
        let parent = node
            .parent_local_id
            .as_deref()
            .and_then(|local_id| node_ids.get(local_id).map(|id| (local_id, id)));
        let linked_now = parent
            .filter(|(local_id, _)| written.contains(local_id) || stored.contains_key(*local_id))
            .map(|(_, id)| id);
        if let (Some((_, parent_id)), None) = (parent, linked_now) {
            deferred_links.push((id.clone(), parent_id));
        }
        statement.execute(params![
            id,
            map_id,
            node.local_id,
            node.label,
            node.node_type,
            node.description,
            node.rich_content_json.as_ref().map(Value::to_string),
            node.position_x,
            node.position_y,
            node.collapsed,
            node.created_by,
            now,
            linked_now,
        ])?;
        written.insert(node.local_id.as_str());
    }
    if !deferred_links.is_empty() {
        let mut link = tx.prepare("UPDATE nodes SET parent_id = ?1 WHERE id = ?2")?;
        for (id, parent_id) in deferred_links {
            link.execute(params![parent_id, id])?;
        }
    }
    Ok(())
}

fn delete_removed_nodes(
    tx: &Transaction<'_>,
    map_id: &str,
    node_ids: &HashMap<String, String>,
) -> rusqlite::Result<()> {
    let ids = node_ids.values().cloned().collect::<Vec<_>>();
    if ids.is_empty() {
        tx.execute("DELETE FROM nodes WHERE map_id = ?1", [map_id])?;
        return Ok(());
    }
    let placeholders = std::iter::repeat_n("?", ids.len())
        .collect::<Vec<_>>()
        .join(",");
    let mut params = vec![rusqlite::types::Value::from(map_id.to_string())];
    params.extend(ids.into_iter().map(rusqlite::types::Value::from));
    tx.execute(
        &format!("DELETE FROM nodes WHERE map_id = ? AND id NOT IN ({placeholders})"),
        rusqlite::params_from_iter(params),
    )?;
    Ok(())
}

fn insert_edges(
    tx: &Transaction<'_>,
    map_id: &str,
    document: &PersistenceMapDocumentDraft,
    node_ids: &HashMap<String, String>,
) -> rusqlite::Result<()> {
    if document.edges.is_empty() {
        return Ok(());
    }
    let now = now();
    let mut statement = tx.prepare(
        r#"INSERT INTO edges (id, map_id, local_id, source_node_id, target_node_id, type, state, created_by, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 'RELATION', 'CONFIRMED', 'USER', ?6, ?6)"#,
    )?;
    for edge in &document.edges {
        statement.execute(params![
            Uuid::new_v4().to_string(),
            map_id,
            edge.local_id,
            required_node_id(node_ids, &edge.source_node_local_id)?,
            required_node_id(node_ids, &edge.target_node_local_id)?,
            now,
        ])?;
    }
    Ok(())
}

fn insert_comments(
    tx: &Transaction<'_>,
    document: &PersistenceMapDocumentDraft,
    node_ids: &HashMap<String, String>,
) -> rusqlite::Result<()> {
    if document.node_comments.is_empty() {
        return Ok(());
    }
    let now = now();
    let mut select =
        tx.prepare("SELECT id FROM node_comments WHERE node_id = ?1 AND local_id = ?2")?;
    let mut update = tx.prepare(
        "UPDATE node_comments SET body = ?1, commenter_label = ?2, scope = ?3, created_by = ?4, updated_at = ?5, deleted_at = NULL, created_at_label = ?7 WHERE id = ?6",
    )?;
    let mut insert = tx.prepare(
        r#"INSERT INTO node_comments (id, node_id, local_id, body, commenter_label, scope, created_by, created_at, updated_at, created_at_label)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9, ?8, ?10)"#,
    )?;
    for comment in &document.node_comments {
        let node_id = required_node_id(node_ids, &comment.node_local_id)?;
        let existing: Option<String> = select
            .query_row(params![node_id, comment.local_id], |row| row.get(0))
            .optional()?;
        if let Some(id) = existing {
            update.execute(params![
                comment.body,
                comment.commenter_label,
                comment.scope,
                comment.created_by,
                now,
                id,
                comment.created_at_label
            ])?;
            continue;
        }
        insert.execute(params![
            Uuid::new_v4().to_string(),
            node_id,
            comment.local_id,
            comment.body,
            comment.commenter_label,
            comment.scope,
            comment.created_by,
            now,
            comment.created_at.as_deref().unwrap_or(&now),
            comment.created_at_label,
        ])?;
    }
    Ok(())
}

fn delete_removed_comments(
    tx: &Transaction<'_>,
    map_id: &str,
    document: &PersistenceMapDocumentDraft,
) -> rusqlite::Result<()> {
    let mut statement = tx.prepare("SELECT c.id, c.local_id, n.local_id FROM node_comments c JOIN nodes n ON c.node_id = n.id WHERE n.map_id = ?1")?;
    let comments = statement
        .query_map([map_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    // A stored comment survives only when the draft still has a comment with the same local id on
    // the same node; a stored comment missing either local id never matches and is removed.
    let kept = document
        .node_comments
        .iter()
        .map(|comment| (comment.local_id.as_str(), comment.node_local_id.as_str()))
        .collect::<HashSet<_>>();
    let mut delete = None;
    for (id, local_id, node_id) in comments {
        let survives = matches!(
            (local_id.as_deref(), node_id.as_deref()),
            (Some(local_id), Some(node_id)) if kept.contains(&(local_id, node_id))
        );
        if !survives {
            // Prepared on first use: most saves remove no comment.
            if delete.is_none() {
                delete = Some(tx.prepare("DELETE FROM node_comments WHERE id = ?1")?);
            }
            delete.as_mut().expect("prepared above").execute([id])?;
        }
    }
    Ok(())
}

fn required_node_id(
    node_ids: &HashMap<String, String>,
    local_id: &str,
) -> rusqlite::Result<String> {
    node_ids
        .get(local_id)
        .cloned()
        .ok_or_else(|| rusqlite::Error::InvalidParameterName(local_id.to_string()))
}

fn json_column(raw: Option<String>) -> Option<Value> {
    raw.and_then(|value| serde_json::from_str(&value).ok())
}

fn build_map_markdown(document: &PersistedMapDocument) -> String {
    let mut lines = vec![
        format!("# {}", document.map.summary.title),
        String::new(),
        "## Map".to_string(),
        format!("Map: {}", document.map.summary.id),
        String::new(),
        "## Nodes".to_string(),
    ];
    for node in &document.nodes {
        let mut line = format!("- {} ({})", node.label, node.r#type.to_ascii_lowercase());
        if !node.description.is_empty() {
            line.push_str(": ");
            line.push_str(&node.description);
        }
        lines.push(line);
    }
    for node in &document.nodes {
        if let Some(body) = node
            .rich_content_json
            .as_ref()
            .and_then(|value| value.get("body"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            lines.push(String::new());
            lines.push(format!("### {} body", node.label));
            lines.push(body.to_string());
        }
    }
    lines.extend([
        String::new(),
        "## Next Actions".to_string(),
        if document.nodes.is_empty() {
            "- Add map nodes before producing a full report.".to_string()
        } else {
            "- Continue refining the strongest confirmed branch.".to_string()
        },
    ]);
    lines.join("\n")
}

fn now() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// Save/load latency benchmark for the persistence hot path. Ignored by default; run with
/// `cargo test --release --manifest-path apps/server-rs/Cargo.toml bench_ -- --ignored --nocapture`.
#[cfg(test)]
mod bench {
    use super::*;
    use crate::models::validate_draft;
    use serde_json::json;
    use std::time::{Duration, Instant};

    /// A draft at the given size: a tree (`chain` = one deep path, otherwise ~4 children per node),
    /// one custom connection and two comments per node, Markdown bodies on every node.
    fn sized_draft(nodes: usize, chain: bool, salt: &str) -> LocalIdeaMapDraft {
        let nodes_json: Vec<_> = (0..nodes)
            .map(|i| {
                let mut node = json!({
                    "id": format!("n{i}"), "label": format!("{salt} node {i}"),
                    "description": "説明".repeat(20),
                    "position": {"left": format!("{}%", i % 100), "top": format!("{}%", i / 100)},
                    "createdBy": "user", "subitems": ["a", "b"],
                    "markdownContent": {"body": format!("# {salt}\n\n本文 {i}"), "updatedAt": "2026-01-01T00:00:00Z"}
                });
                if i > 0 {
                    let parent = if chain { i - 1 } else { (i - 1) / 4 };
                    node["parentId"] = json!(format!("n{parent}"));
                }
                node
            })
            .collect();
        let connections: Vec<_> = (1..nodes)
            .map(|i| json!({"id": format!("c{i}"), "sourceNodeId": format!("n{i}"), "targetNodeId": format!("n{}", (i * 7) % nodes), "kind": "custom"}))
            .collect();
        let comments: Vec<_> = (0..(nodes * 2).min(400))
            .map(|i| json!({"id": format!("m{i}"), "nodeId": format!("n{}", i % nodes), "body": format!("{salt} comment {i}"), "commenterLabel": "自分", "createdAtLabel": "2026-01-01T00:00:00Z", "scope": "local_note"}))
            .collect();
        serde_json::from_value(json!({
            "version": 1, "hasStarted": true, "theme": salt, "nodes": nodes_json,
            "connections": connections, "nodeComments": comments,
            "selectedNodeId": "n0", "selectedPromptActionId": "customer_profile"
        }))
        .unwrap()
    }

    fn report(name: &str, mut samples: Vec<Duration>) {
        samples.sort();
        let pick = |p: f64| samples[((samples.len() as f64 - 1.0) * p).round() as usize];
        let mean = samples.iter().sum::<Duration>() / samples.len() as u32;
        println!(
            "{name:<44} n={:<4} mean={:>9.3?} p50={:>9.3?} p95={:>9.3?} p99={:>9.3?} max={:>9.3?}",
            samples.len(),
            mean,
            pick(0.50),
            pick(0.95),
            pick(0.99),
            samples[samples.len() - 1]
        );
    }

    fn run(label: &str, url: &str, nodes: usize, iterations: usize) {
        let db = Db::open(url, false).unwrap();
        let map = db.create_map("bench", "bench").unwrap();
        let drafts = [
            sized_draft(nodes, false, "a"),
            sized_draft(nodes, false, "b"),
        ];
        // Warm up (also performs the initial full insert).
        for step in 0..5 {
            db.save_map("bench", &map.id, &drafts[step % 2], None)
                .unwrap();
        }
        let mut saves = Vec::with_capacity(iterations);
        let mut loads = Vec::with_capacity(iterations);
        for step in 0..iterations {
            let started = Instant::now();
            let SaveResult::Ok(_) = db
                .save_map("bench", &map.id, &drafts[step % 2], None)
                .unwrap()
            else {
                panic!("save failed")
            };
            saves.push(started.elapsed());
            let started = Instant::now();
            db.get_map("bench", &map.id).unwrap().unwrap();
            loads.push(started.elapsed());
        }
        report(&format!("save_map {label} {nodes} nodes"), saves);
        report(&format!("get_map  {label} {nodes} nodes"), loads);
    }

    #[test]
    #[ignore]
    fn bench_save_and_load() {
        for nodes in [1, 10, 50, 200] {
            run("memory", "file::memory:", nodes, 300);
        }
        let directory = tempfile::tempdir().unwrap();
        for nodes in [10, 200] {
            let url = format!(
                "file:{}",
                directory.path().join(format!("b{nodes}.db")).display()
            );
            run("file  ", &url, nodes, 150);
        }
    }

    #[test]
    #[ignore]
    fn bench_validate_draft() {
        for (label, chain) in [("tree ", false), ("chain", true)] {
            let draft = sized_draft(200, chain, "v");
            for _ in 0..20 {
                validate_draft(&draft).unwrap();
            }
            let samples = (0..500)
                .map(|_| {
                    let started = Instant::now();
                    validate_draft(&draft).unwrap();
                    started.elapsed()
                })
                .collect();
            report(&format!("validate_draft {label} 200 nodes"), samples);
        }
    }
}
