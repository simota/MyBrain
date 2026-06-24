# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

MyBrain — an AI thinking canvas that grows vague thinking themes into testable thought experiments. The repo is **a design package plus a runnable v0.1 Alpha prototype**, not a production application. Most of the value lives in `docs/` (strategy → handoff), `apps/web/` (the React frontend), and `apps/server/` (the Hono backend). User-facing explanations are written in Japanese; code, identifiers, commands, and filenames stay in English.

## Layout

npm-workspace monorepo (since ADR-0002, `docs/architecture/decisions/`):

- `apps/web/` — Vite + React 19 + TS frontend (`index.html`, `src/`, `vite.config.ts`, `design_tokens.json`, package `ideamap-studio-alpha`).
- `apps/server/` — Hono + TS backend, `/v1` API + `ai.v1` schema + mock AI provider (package `ideamap-backend`).
- Root `package.json` is the workspace root (`workspaces: ["apps/*"]`); a single root `package-lock.json` and hoisted `node_modules`. `packages/shared` (for the shared `ai.v1` schema/types) is planned for v0.2 but not created yet.

## Commands

Run from the repo root (workspace delegates with `--workspace`/`-w`):

- `npm install` — install all workspaces (single root lockfile)
- `npm run dev` — frontend dev server at `http://localhost:5173/` (= `npm -w apps/web run dev`)
- `npm run build` — frontend typecheck (`tsc --noEmit`) + production build. Closest thing to a test gate; **run before reporting frontend work done.**
- `npm test` — frontend (vitest) + backend (vitest) test suites
- `npm -w apps/server run typecheck` / `npm -w apps/server test` — backend gate
- `npm -w apps/web run preview` — preview the frontend production build

Non-code validation (much of the repo is docs/JSON):

- `python3 -m json.tool package_manifest.json` — validate the package manifest
- `python3 -m json.tool apps/web/design_tokens.json` — validate design tokens
- `python3 -m http.server 8000` — serve the repo to review `prototype/static_mockup.html`

There is no lint config or CI yet. Frontend and backend each have a vitest suite; `npm test` runs both.

## Architecture

The frontend is one screen: `apps/web/index.html` → `src/main.tsx` → `src/App.tsx` (a thin shell) (+ `src/App.css`). `apps/web/src/` is split into `domain/` (types, `nodeFactory`, `hypothesis`), `data/` (seed, constants), `theme/` (`cssVars`), `state/` (`useIdeaMap`), `components/{canvas,panel,shell}/`, and `lib/` (`ai.ts`, `schema.ts`). The backend lives in `apps/server/src/` (Hono `/v1` routes, `schemas.ts` = `ai.v1`, `aiProvider.ts` = mock-default provider seam, `aiValidation.ts`, `errors.ts`, `middleware.ts`). The frontend reaches AI only through `lib/ai.ts`'s `AiClient` (`MockAiClient` by default; `HttpAiClient` hits `apps/server`'s `/v1` when `VITE_API_BASE_URL` is set).

Key concepts to preserve when editing:

- **Two distinct kinds of map data.** `IdeaNode` is confirmed map state; `GhostSuggestion` is an AI candidate. They are separate types, separate state arrays (`nodes` vs `ghosts`), and must stay separate in UI, future API contracts, and persistence. Accepting a ghost (`acceptGhost`) converts it into a node; dismissing it (`dismissGhost`) must never mutate confirmed nodes.
- **Design tokens drive styling.** `design_tokens.json` is imported and projected into CSS custom properties via the `cssVars` object. Add new visual constants as tokens, not hardcoded values.
- **Experiment draft is derived, not stored.** `buildHypothesis()` recomputes the internal `HypothesisSnapshot` from the selected node and its typed children (customer/problem/solution/risk/mvp/competitor). The right-side **Thinking Panel** renders an experiment draft, open questions, and the next experiment action — it is a thinking surface, not a generic details inspector.
- AI is **mocked/local** in the Alpha. There are no real model calls yet.

## Product invariants (do not violate)

These come from `docs/CHARTER.md` and define the product:

- MyBrain is an **AI thinking canvas, not a generic mind-map generator**.
- AI proposes candidates as **ghost nodes**; it must never silently commit nodes. The user accepts before anything becomes confirmed map data.
- Visible AI suggestions are limited to **6 or fewer**.
- When real AI is added, output **must be schema-validated before reaching UI state**, and raw user thinking themes / prompts / provider responses / tokens must never be logged. Treat user thinking themes and prompts as sensitive.
- The right panel stays a Thinking Panel (experiment draft / questions / next action); AI copy stays tentative, evidence-aware, and experiment-oriented.

## Scope guardrails

The project is gated on Alpha user evidence (see `docs/16_alpha_evidence_decision.md`). Until the Alpha gate and v0.2 scope reconciliation are complete, **do not** wire a real AI provider (`apps/server` ships a mock-default provider; real wiring is gated behind `M0_GATE_PASSED`) or add auth, billing, database persistence, realtime collaboration, or Markdown export. **Do not** migrate from Vite/local-canvas to Next.js or React Flow without an ADR recording why the current path is insufficient.

## Docs and workflow conventions

- `docs/` uses a numeric prefix ordering (`00_executive_summary` → `18_product_roadmap`); preserve it and read `docs/00`, `docs/02`, `docs/08`, `docs/CHARTER.md` to get oriented. Architecture decisions live in `docs/architecture/decisions/` (ADRs). Use lowercase underscore-separated filenames for new docs/CSVs. Keep JSON two-space indented.
- Update `package_manifest.json` whenever you add or remove packaged files.
- This repo is driven by a Charter/agent workflow: `docs/CHARTER.md` is the active plan, `docs/CHARTER.run.log.md` and `.agents/PROJECT.md` log agent actions. Follow `AGENTS.md` for repository-level conventions.
- Use clear, imperative commit messages. Preserve other agents' work — never revert or overwrite changes you did not make.
