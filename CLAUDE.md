# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

MyBrain — an AI thinking canvas that grows vague thinking themes into testable thought experiments. The repo is **a design package plus a runnable v0.1 Alpha prototype**, not a production application. Most of the value lives in `docs/` (strategy → handoff), `apps/web/` (the React frontend), `apps/server-rs/` (the Rust + axum backend), and `apps/desktop/` (the Tauri desktop shell). User-facing explanations are written in Japanese; code, identifiers, commands, and filenames stay in English.

## Layout

npm-workspace monorepo (since ADR-0002, `docs/architecture/decisions/`):

- `apps/web/` — Vite + React 19 + TS frontend (`index.html`, `src/`, `vite.config.ts`, `design_tokens.json`, package `ideamap-studio-alpha`). Ships a Rust→WASM auto-layout crate at `wasm/canvas_layout/` (built via `build:wasm`) with a JS fallback.
- `apps/server-rs/` — Rust + axum 0.8 backend (crate `ideamap-server`): `/v1/*` REST + `/mcp` JSON-RPC + `/openapi.json`, rusqlite/SQLite (WAL, soft-delete), and mock AI endpoints emitting fixed `ai.v1` responses. Not an npm workspace; built and tested with cargo.
- `apps/desktop/` — Tauri 2 desktop shell wrapping the web app (package `ideamap-desktop`).
- Root `package.json` is the workspace root (`workspaces: ["apps/*"]`, covering `apps/web` and `apps/desktop`); a single root `package-lock.json` and hoisted `node_modules`. `packages/shared` (for the shared `ai.v1` schema/types) is planned for v0.2 but not created yet.

## Commands

Run from the repo root (npm scripts delegate to web/desktop workspaces or to cargo for the Rust backend):

- `npm install` — install all npm workspaces (single root lockfile)
- `npm run dev` — frontend dev server at `http://localhost:5173/` (= `npm -w apps/web run dev`)
- `npm run build` — frontend typecheck (`tsc --noEmit`) + production build. Closest thing to a frontend test gate; **run before reporting frontend work done.**
- `npm test` — runs the frontend vitest suite **and** the backend cargo tests
- `npm run server:dev` / `npm run server:build` / `npm run server:test` — Rust backend run / build / `cargo test`
- `npm run typecheck` — backend `cargo check` (the backend is Rust; it is **not** typechecked with tsc/vitest)
- `npm run desktop:dev` / `npm run desktop:build` — Tauri desktop shell
- `npm -w apps/web run build:wasm` — build the Rust auto-layout crate to WASM (`wasm/canvas_layout/`) and copy it into the web app
- `npm -w apps/web run preview` — preview the frontend production build

Non-code validation (much of the repo is docs/JSON):

- `python3 -m json.tool package_manifest.json` — validate the package manifest
- `python3 -m json.tool apps/web/design_tokens.json` — validate design tokens
- `python3 -m http.server 8000` — serve the repo to review `prototype/static_mockup.html`

There is no lint config or CI yet. The frontend has a vitest suite and the backend has a cargo test suite; `npm test` runs both.

## Architecture

The frontend is a state-driven two-screen app (no SPA router): `apps/web/index.html` → `src/main.tsx` → `src/App.tsx`. `App.tsx` branches on `activeCanvasId && activeDraft` — when set it renders the **Workspace** (`components/shell/Workspace.tsx`), otherwise the **canvas library home** (`components/home/CanvasHome.tsx`); a reload returns to the library. `apps/web/src/` is split into `domain/` (types, `nodeFactory`, `hypothesis`, `autoLayout` JS fallback, `exportContent`), `data/` (seed, constants), `theme/` (`cssVars`), `state/` (`useIdeaMap` — undo/redo ≤60, keyboard ops, drag), `components/{home,canvas,panel,shell,markdown}/`, `lib/` (persistence + desktop file clients), and `wasm/` (the WASM auto-layout binding). The backend lives in `apps/server-rs/src/` (Rust + axum): `main.rs` (`/v1/*` REST + `/mcp` JSON-RPC + `/openapi.json` + SSE `/v1/maps/events`), `db.rs` (rusqlite/SQLite, WAL, soft-delete `deleted_at`), `auth.rs` (HMAC-SHA256 signed tokens / personal mode / trusted-header fallback), `mcp.rs` (the MCP tool surface), `models.rs`, `events.rs`.

Key concepts to preserve when editing:

- **Confirmed map data only.** `IdeaNode` is the editable map state (id, label, `displayLabel?`, `type?`, description, `markdownContent?`, position as CSS %, `parentId?`, `createdBy`, `tone?`, `icon?`, `subitems?`). `NodeType` is `root | idea | customer | problem | solution | revenue | competitor | risk | mvp | learning`. Ghost candidate creation/adoption has been fully removed — there is no ghost/candidate/adopt machinery in `apps/web/src`, and any stale ghost draft fields must not re-enter UI, API, or persistence paths.
- **AI joins through the backend, never the frontend.** The frontend has no AI client and no ghost mechanism. AI participates as an **external agent over MCP** (`POST /mcp`, JSON-RPC, Bearer auth, disabled by default — `MYBRAIN_MCP_ENABLED=true`, on by default in the desktop build). Every MCP write is schema/XSS-validated server-side, persisted to SQLite, and pushed back to the frontend as **confirmed map data** over SSE (`maps_changed`). Per-call caps (nodes/edges/comments/markdown size) and a per-map node cap are enforced server-side.
- **Design tokens drive styling.** `design_tokens.json` is imported and projected into CSS custom properties via the `cssVars` object (`theme/cssVars.ts`), backing ~10 color themes. Add new visual constants as tokens, not hardcoded values.
- **Experiment draft is derived for export, not shown in the panel.** `buildHypothesis()` recomputes the internal `HypothesisSnapshot` from the selected node and its typed children, but its only consumer is the **Markdown export** (`domain/exportContent.ts`) — the snapshot is not rendered in the panel UI. The right-side **Thinking Panel** (`components/panel/ThinkingPanel.tsx`) is a thinking surface, not a generic inspector: it surfaces a basic-info form (title / displayLabel / description / subitems / child nodes), MCP-originated questions (`comments` with scope `mcp`), and a Markdown body editor with preview.
- AI is **mocked/local** in the Alpha. The backend mock AI endpoints (`/v1/maps:generate`, `/v1/hypothesis:generate`, `/v1/validation:generate`) return fixed `ai.v1` responses; a non-mock provider returns `502 AI_OUTPUT_INVALID`. There are no real model calls yet.

## Product invariants (do not violate)

These come from `docs/CHARTER.md` and define the product:

- MyBrain is an **AI thinking canvas, not a generic mind-map generator**. It grows vague themes into testable thought experiments (diverge → critique → shape into experiments → act), and stays a single-user focus tool.
- **AI must never silently flood the map.** AI participates through the backend MCP surface, and every AI write is schema/XSS-validated server-side before it is persisted and surfaced to the UI as confirmed data — invalid output never reaches UI state. (The old "AI proposes ghost nodes that the user accepts" / "≤6 visible suggestions" client-side model is retired; the safeguard now lives in server-side MCP validation and the per-call/per-map caps.)
- Raw user thinking themes / prompts / provider responses / tokens **must never be logged**. Treat user thinking themes and prompts as sensitive.
- The right panel stays a Thinking Panel, not a generic details inspector, and AI-facing copy stays tentative, evidence-aware, and experiment-oriented.

## Scope guardrails

The project is gated on Alpha user evidence (see `docs/16_alpha_evidence_decision.md`). Already implemented and **in scope**: local SQLite persistence (CRUD + optimistic locking + soft-delete + account-deletion API), limited auth (HMAC tokens / personal mode / trusted-header), single-user multi-surface SSE sync (this is **not** multi-user collaborative editing), export to JSON / Markdown / PNG / SVG plus JSON import, the Tauri desktop shell, WASM auto-layout, the MCP server, and the ~10 themes.

Until the Alpha gate and v0.2 scope reconciliation are complete, **do not**: call real LLM models (all AI is mocked; real provider wiring stays gated and AI joins as an external MCP agent), reintroduce in-frontend AI suggestions / ghost UI, add billing, or add production multi-user authentication (OIDC/JWKS is not implemented). **Do not** migrate from Vite / the local React canvas to Next.js or React Flow without an ADR recording why the current path is insufficient.

## Docs and workflow conventions

- `docs/` uses a numeric prefix ordering (`00_executive_summary` → `18_product_roadmap`); preserve it and read `docs/00`, `docs/02`, `docs/08`, `docs/CHARTER.md` to get oriented. Architecture decisions live in `docs/architecture/decisions/` (ADRs). Use lowercase underscore-separated filenames for new docs/CSVs. Keep JSON two-space indented.
- Update `package_manifest.json` whenever you add or remove packaged files.
- This repo is driven by a Charter/agent workflow: `docs/CHARTER.md` is the active plan, `docs/CHARTER.run.log.md` and `.agents/PROJECT.md` log agent actions. Follow `AGENTS.md` for repository-level conventions.
- Use clear, imperative commit messages. Preserve other agents' work — never revert or overwrite changes you did not make.
