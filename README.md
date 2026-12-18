# MyBrain

**MyBrain** is an AI thinking canvas that grows vague thinking themes into testable thought experiments.

The code is the single source of truth: there are no specification or design documents. Behaviour, limits and protections are defined by the implementation and pinned by its tests; this file only says where things are and how to run them.

## Where things are

| Path | What |
|---|---|
| `apps/web/` | Vite + React web app (`src/`, design tokens in `design_tokens.json`) |
| `apps/server-rs/` | Rust (axum + SQLite) local API: REST `/v1/*`, MCP `POST /mcp`, `/openapi.json` |
| `apps/desktop/` | Tauri desktop shell bundling the web app and the API |
| `apps/ios/` | SwiftUI iOS / iPadOS client; see [apps/ios/README.md](apps/ios/README.md) |
| `contracts/` | Limits, position cases and the tree-import schema shared across implementations |
| `scripts/` | Gate helpers called by `make verify` |

## Run

```bash
npm install
make dev-all          # API on http://localhost:8787 and web on http://localhost:5173 with a per-run token
```

To start them separately, give the API and the web app the same development token:

```bash
IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN=<32+ characters> npm run server:dev
VITE_IDEAMAP_DEV_AUTH_TOKEN=<the same token> npm run dev
```

Desktop app: `npm run desktop:dev`; packaged build: `npm run desktop:build`. iOS: see [apps/ios/README.md](apps/ios/README.md).

## Configuration

| Variable | Read by | Sets |
|---|---|---|
| `IDEAMAP_AUTH_PERSONAL_MODE`, `IDEAMAP_LOCAL_API_TOKEN`, `IDEAMAP_AUTH_PERSONAL_SUBJECT` | API | Personal-mode auth and its token |
| `IDEAMAP_AUTH_TOKEN_SECRET`, `IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER` | API | Signed tokens; trusted-header fallback for development |
| `IDEAMAP_ALLOWED_HOSTS`, `IDEAMAP_CORS_ORIGINS` | API | Accepted Host names and extra Origins |
| `DATABASE_URL`, `PORT` | API | SQLite file (`file:` URL) and listen port |
| `MYBRAIN_MCP_ENABLED`, `MYBRAIN_MCP_TOKEN` | API | Turn on `POST /mcp` and its token |
| `VITE_API_BASE_URL`, `VITE_IDEAMAP_DEV_AUTH_TOKEN` | Web | API address; development token (embedded in the bundle, never for production) |
| `MYBRAIN_DESKTOP_API_PORT`, `IDEAMAP_DESKTOP_API_BIN` | Desktop | API port; API binary override |

What each value is checked against lives in `apps/server-rs/src/auth.rs`, `apps/server-rs/src/main.rs` and `apps/desktop/src-tauri/src/lib.rs`. To connect an MCP client, open 「設定」 (Settings) → 「MCP接続」 (MCP connection) in the app; `tools/list` describes every tool.

## Verify

```bash
make verify
```

The one gate a person, an agent and CI all run. `make help` lists each check it is made of.
