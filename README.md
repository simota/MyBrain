# MyBrain

This repository contains the design documents and the current local application implementation for **MyBrain**, a product for creating thinking themes, digging deeper into them, and supporting experiments.
The concept is **"an AI thinking canvas that grows vague thinking themes into testable thought experiments."**

## Repository contents

```text
MyBrain/
├─ README.md
├─ AGENTS.md
├─ CLAUDE.md
├─ package.json
├─ package-lock.json
├─ package_manifest.json
├─ Makefile
├─ apps/
│  ├─ web/
│  │  ├─ index.html
│  │  ├─ package.json
│  │  ├─ design_tokens.json
│  │  └─ src/
│  │     ├─ App.tsx
│  │     ├─ components/
│  │     ├─ data/
│  │     ├─ domain/
│  │     ├─ lib/
│  │     ├─ state/
│  │     ├─ theme/
│  │     ├─ wasm/
│  │     └─ main.tsx
│  ├─ server-rs/
│  │  ├─ Cargo.toml
│  │  └─ src/
│  │     ├─ main.rs
│  │     ├─ db.rs
│  │     ├─ auth.rs
│  │     ├─ events.rs
│  │     ├─ mcp.rs
│  │     └─ models.rs
│  ├─ desktop/
│  │  ├─ package.json
│  │  └─ src-tauri/
│  └─ ios/
│     ├─ MyBrainKit/
│     └─ scripts/
├─ docs/
│  ├─ 00_executive_summary.md … 28_*.md  (in numeric order; the full file list is in package_manifest.json)
│  ├─ CHARTER.md
│  ├─ CHARTER.roster.yaml
│  ├─ CHARTER.run.log.md
│  ├─ architecture/
│  └─ specs/
├─ assets/
│  ├─ ui_v1_dashboard.png
│  ├─ ui_v2_refined_mindmap.png
│  └─ assets_readme.md
├─ backlog/
│  ├─ mvp_user_stories.csv
│  └─ release_plan.csv
├─ prompts/
│  └─ ai_actions_prompt_pack.md
├─ prototype/
│  └─ static_mockup.html
```

## Color themes

On web and desktop, you can switch themes from 「テーマ」 (Theme) in the map library or from 「設定」 (Settings) while editing. 「Hacker」 renders branches with a dark grid and glowing connector lines, and 「付箋ボード」 (Sticky Note Board) renders them with colored paper and tape. The selection is saved on the device and does not change the map content. On iOS you can choose color schemes with the same names.

## Switching the view

At the top of the editing screen, you can display the same map as a mind map, a logic tree, a pyramid, a mandala, or free placement. Switching does not change the content. iOS has no view switcher.

The mandala is a 3×3 grid: it places children around the central theme, and outside that it draws a 3×3 grid centered on each cell. Add with the "＋" cell, and press Space to make the selected node the center. Pressing Space on the center node returns to the level above.

## Adding branches to a map in bulk

In any view other than free placement, select the node to use as the parent and press 「一括入力」 (Bulk input) at the bottom. When a node has focus, Shift + Enter also opens it. Pasting multi-line text into a node opens a preview with that content.

One line is one node. Increasing the leading whitespace makes a line a child; returning to the same indentation places it at the same level. Blank lines are ignored. Click a branch in the preview to edit the corresponding line. Confirm with 「マップに追加」 (Add to map) (⌘ / Ctrl + Enter); the added branches can be reverted together with a single undo.

In the input field, select one or more lines and use the indent button or ⌘ / Ctrl + ] to move them down a level, and ⌘ / Ctrl + [ to move them back. The branch corresponding to the line being edited is highlighted in the preview.

## Navigating large maps

Press ⌘ / Ctrl + K on the map to search node names, display labels, descriptions, subitems, and Markdown bodies. Choose a result with ↑ ↓ and press Enter to center that node. Esc closes the search.

In any view other than free placement, a minimap appears at the bottom right when the map overflows the screen. On narrow screens, open it with the map icon. Click or drag to change the visible area. When the minimap has focus, move with the arrow keys and press Enter to return to the selected node.

## Running and verifying

```bash
npm install
npm run dev
```

`npm run dev` starts the Vite dev server for `apps/web`. Local URL:

```text
http://localhost:5173/
```

To start the Rust backend API:

```bash
npm run server:dev
```

API check URL:

```text
http://localhost:8787/v1/healthz
```

By default the web app uses the API at `http://localhost:8787`. `make dev-all` generates a REST token for each launch and passes it to the API and the Vite dev server. To connect to a different API host, set `VITE_API_BASE_URL`.

Edits are saved to an on-device draft and synced in order from a per-canvas queue after a 700 ms wait. Returning to the library sends any pending content; when communication fails, the draft is kept and retried when the connection recovers, on a check every 3 seconds, and on the 「同期」 (Sync) action. On a revision conflict with an external update, automatic overwriting stops. Edits made during a conflict can be saved as JSON from 「出力」 (Export). A canvas's local ID does not change after the first sync.

JSON import supports exported JSON (`ideamap.export.v1`) and [tree JSON (`ideamap.tree.v1`)](docs/specs/tree_import_format.md), which can be written by hand or produced by external tools. Before saving, it validates 1–200 nodes, at most 400 connector lines and 400 comments each, and the element types, IDs, references, and parent–child cycles. Labels (120 characters) and descriptions (1,000 characters) are counted in Unicode characters; Markdown bodies (20,000 bytes) and comment bodies (4,000 bytes) are counted in UTF-8 bytes. [Bug-fix and verification record](docs/24_persistence_bugfix_verification.md) describes the regression verification of saving, MCP, and input operations.

For personal use, set `IDEAMAP_AUTH_PERSONAL_MODE=true` and an `IDEAMAP_LOCAL_API_TOKEN` of 32 or more characters, and send the same value as `Authorization: Bearer <local-token>`. Starting personal mode without a token is refused. Startup also fails, rather than ignoring the value, when `IDEAMAP_LOCAL_API_TOKEN` or `IDEAMAP_AUTH_TOKEN_SECRET` is shorter than 32 characters, or when `IDEAMAP_AUTH_PERSONAL_SUBJECT` (the personal-mode subject; default `local|default`) exceeds 200 bytes. On desktop, Tauri generates the token for each launch and passes it to the web client over IPC. The REST and MCP tokens are separate. To use signed tokens, disable personal mode and set an `IDEAMAP_AUTH_TOKEN_SECRET` of 32 or more characters. `IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER=true` is only for trusted development environments and cannot bypass personal-mode token verification.

```bash
make dev-all
# When starting them separately, pass the same development token to the API and the web app
IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN=<development token of 32+ characters> npm run server:dev
VITE_IDEAMAP_DEV_AUTH_TOKEN=<the same development token> npm run dev
IDEAMAP_AUTH_TOKEN_SECRET=<random value of 32+ characters> npm run server:dev
VITE_IDEAMAP_DEV_AUTH_TOKEN=<development signed-token> npm run dev
```

REST validates the allowed Origin and Host, and requires `Content-Type: application/json` for POST/PUT and for context deletions with a body. `IDEAMAP_ALLOWED_HOSTS` is a comma-separated list of host names (default `localhost,127.0.0.1,[::1]`), and `IDEAMAP_CORS_ORIGINS` is a comma-separated list of additional Origins. Host settings do not include ports. The rate limit for the mock AI routes (such as `/v1/maps:generate`) is 30 requests / 60 seconds shared across all routes, and `X-Forwarded-For` is not trusted. The `x-request-id` in error responses echoes the sent value only when it is at most 128 characters of alphanumerics and `-` `_` `.` `:`; otherwise the server issues a UUID.

Saved JSON is limited to 8 MiB for the whole draft, and the HTTP body to that value + 4 KiB. Unknown fields in a draft are rejected on import. Markdown is stored as source text; at display time HTML is rendered as text and dangerous URLs are restricted. Node coordinates are percentages of the logical canvas and are always normalized to `"N%"` when saved or sent (numbers and `px` in old data are read as the same number of percent; `docs/specs/node_position_contract.md`). Comment `createdAt` / `createdAtLabel` are preserved on save and import.

Even when writing to the device fails, DB sync continues, and you can save the in-memory edits from 「JSONを保存」 (Save JSON) on screen. Drafts that cannot be restored and concurrent edits from another tab are not discarded automatically; from 「確認・修正」 (Review & fix) you can export and fix the original JSON and restore it into a different canvas. Data you no longer need can be removed from this device with 「削除」 (Delete) (this cannot be undone; maps already synced to the store remain). For details and regression verification, see [the save and REST protection fix record](docs/25_persistence_hardening.md).

Production Auth provider integration is planned for later implementation. The current Rust API supports local personal mode, trusted header fallback, and internal signed tokens. OIDC/JWKS integration is not implemented.

SSE update notifications are subscribed with the same Bearer or trusted subject header as the regular API, and after a disconnect the client re-obtains credentials and reconnects. The desktop's current-map information is reported with the screen's session ID and cleared on exit; it is not returned to MCP when the 10-second updates have stopped for 30 seconds or more, or after the map is deleted.

`VITE_IDEAMAP_DEV_AUTH_TOKEN` is embedded in the browser bundle, so do not use it to hold production tokens. In production, pass the token from an auth provider/session getter, for example `configurePersistenceAuthTokenProvider(() => getSessionToken())`.

To check the local MCP endpoint manually, set an MCP-specific token separate from the regular `/v1` API authentication. MCP is disabled by default in server dev, and `POST /mcp` is registered only when `MYBRAIN_MCP_ENABLED=true`. For HTTP MCP clients it supports `initialize` / `notifications/initialized` / `ping` and tool calls.

```bash
MYBRAIN_MCP_ENABLED=true MYBRAIN_MCP_TOKEN=<local-mcp-token> npm run server:dev
```

```bash
curl -s http://localhost:8787/mcp \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <local-mcp-token>' \
  -d '{"jsonrpc":"2.0","id":"tools","method":"tools/list"}'
```

For enabling MCP and configuring clients, see `docs/specs/mcp_server_setup.md`; for the calling conventions for LLM/MCP clients, see `docs/specs/mcp_server_llm_guide.md`.
Use `mybrain` as the MCP server name when registering with Claude Code.

The Rust API creates the SQLite data directory and schema automatically at startup. There is no separate DB preparation command.

The default development connection is `file:.data/ideamap.dev.db`; relative paths are resolved from the directory where the API was started (the repository root for `npm run server:dev` / `make dev-server`). `.data/` is not tracked by git. To use a different SQLite file, specify it as `DATABASE_URL=file:/absolute/path/to/ideamap.db`.

To start the desktop app:

```bash
npm run desktop:dev
```

In desktop mode, Tauri starts the local API at `http://127.0.0.1:48787` by default, and the SQLite DB is placed under the OS app data directory. It falls back to a dynamic port only when `48787` is in use. MCP is enabled by default when the desktop app starts, and a per-launch local token is passed to the runtime config. To connect from an external client with a fixed token, set `MYBRAIN_MCP_TOKEN=<token>`; to change the port, set `MYBRAIN_DESKTOP_API_PORT=<port>`. To disable MCP, set `MYBRAIN_MCP_ENABLED=false`.

Internal desktop packaged build:

```bash
npm run desktop:build
```

This build creates the release binary of `apps/server-rs` and the production build of `apps/web`, and bundles the local API sidecar into the Tauri bundle resources. On macOS/Linux the launch target inside the bundle is `server-rs/ideamap-server`, and on Windows it is `server-rs/ideamap-server.exe`. The default internal smoke build on macOS stops at the `.app` bundle; the DMG is created explicitly as the external distribution gate with `npm --workspace apps/desktop exec tauri build -- --bundles dmg`. Run the Windows smoke build on a real Windows machine or Windows CI, and confirm that the packaged app starts without using `IDEAMAP_DESKTOP_API_BIN`. External distribution is held at the release gate until macOS signing/notarization and Windows installer/code-signing readiness pass.

Verification commands:

```bash
npm --workspace apps/web run build:wasm
npm run build
npm test
npm run typecheck
python3 -m json.tool package_manifest.json
python3 -m json.tool apps/web/design_tokens.json
```

`build:wasm` is an optional command for updating the Rust/Wasm binary for canvas auto-layout. The regular frontend build works with the pre-generated Wasm and the TypeScript fallback.

### iOS app

`apps/ios/` contains a native SwiftUI iOS / iPadOS 17+ client ([apps/ios/README.md](apps/ios/README.md); design in [docs/ios/](docs/ios/architecture.md); [ADR-0005](docs/architecture/decisions/0005-ios-native-client.md)). It connects to the existing API (`apps/server-rs`) with a Bearer token and edits with on-device storage + DB sync. Non-UI logic lives in the Swift package `apps/ios/MyBrainKit` and can be tested on macOS / Linux. `make verify` also runs the iOS tests when Swift is available, and CI (`.github/workflows/verify.yml`) always runs them.

```bash
cd apps/ios/MyBrainKit && swift test            # logic (works on Linux)
sh apps/ios/scripts/run_integration_tests.sh    # includes contract tests against the real API
make check-ios-parity                           # check that the parity fixtures generated from the web implementation are up to date
open apps/ios/MyBrain.xcodeproj                 # app (macOS + Xcode 15 or later)
```

## Recommended reading order

1. `docs/00_executive_summary.md` for the overall picture
2. `docs/22_domain_language.md` for the terminology of "growing thought experiments"
3. `docs/02_mvp_scope.md` for the MVP scope
4. `docs/03_ux_flows.md` and `docs/04_ui_design_spec.md` for the experience and screens
5. `docs/05_mindmap_interaction_spec.md` and `docs/06_ai_experience_spec.md` for the core specs
6. `docs/07_information_architecture_data_model.md`, `docs/08_technical_architecture.md`, and `docs/13_implementation_handoff.md` for the current implementation structure
7. `docs/14_alpha_test_plan.md` and `docs/15_alpha_observation_template.md` to run the Alpha experiment
8. After the Alpha No-Go, manage the retest with `docs/17_v0_1_ux_repair_charter.md`, `docs/19_v0_1_alpha_retest_readiness_kit.md`, and `docs/20_v0_1_alpha_retest_evidence_log.md`

## Key design principles

- Design it **not as a service for making mind maps, but as a service for growing thought experiments**.
- The touchpoint with AI is **via MCP** from external agents (the tools at `POST /mcp`); changes are validated server-side and then reflected in confirmed map data. The frontend has no AI client and no ghost candidate mechanism.
- The UI makes the central canvas the protagonist, and the right panel is a **Thinking Panel**, not "details".
- The MVP postpones collaborative editing and automatic slide generation, and focuses on **the experience of one user taking an idea all the way to an experiment plan**.

Generated: 2026-06-16
