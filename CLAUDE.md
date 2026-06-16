# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

IdeaMap Studio — an AI thinking canvas that grows vague business ideas into verifiable business hypotheses. The repo is **a design package plus a runnable v0.1 Alpha prototype**, not a production application. Most of the value lives in `docs/` (strategy → handoff) and `src/` (the Alpha prototype). User-facing explanations are written in Japanese; code, identifiers, commands, and filenames stay in English.

## Commands

The app is Vite + React 19 + TypeScript:

- `npm install` — install dependencies
- `npm run dev` — dev server at `http://localhost:5173/`
- `npm run build` — typecheck (`tsc --noEmit`) then production build. This is the closest thing to a test gate; **run it before reporting code work done.**
- `npm run preview` — preview the production build

Non-code validation (used heavily because much of the repo is docs/JSON):

- `python3 -m json.tool package_manifest.json` — validate the package manifest
- `python3 -m json.tool design_tokens.json` — validate design tokens
- `python3 -m http.server 8000` — serve the repo to review `prototype/static_mockup.html`

There is no lint config, automated test suite, or CI. Do not assume `npm test` exists.

## Architecture

The entire prototype is one screen: `index.html` → `src/main.tsx` → `src/App.tsx` (+ `src/App.css`). `src/App.tsx` currently holds, in order: type definitions, dummy seed data (`initialNodes`, `initialGhosts`), CSS-variable bindings, the `App` component with local state, and the presentational subcomponents.

Key concepts to preserve when editing:

- **Two distinct kinds of map data.** `IdeaNode` is confirmed map state; `GhostSuggestion` is an AI candidate. They are separate types, separate state arrays (`nodes` vs `ghosts`), and must stay separate in UI, future API contracts, and persistence. Accepting a ghost (`acceptGhost`) converts it into a node; dismissing it (`dismissGhost`) must never mutate confirmed nodes.
- **Design tokens drive styling.** `design_tokens.json` is imported and projected into CSS custom properties via the `cssVars` object. Add new visual constants as tokens, not hardcoded values.
- **Hypothesis is derived, not stored.** `buildHypothesis()` recomputes a `HypothesisSnapshot` from the selected node and its typed children (customer/problem/solution/risk/mvp/competitor). The right-side **Thinking Panel** renders hypothesis, open questions, and the next validation action — it is a thinking surface, not a generic details inspector.
- AI is **mocked/local** in the Alpha. There are no real model calls yet.

## Product invariants (do not violate)

These come from `docs/CHARTER.md` and define the product:

- IdeaMap Studio is an **AI thinking canvas, not a generic mind-map generator**.
- AI proposes candidates as **ghost nodes**; it must never silently commit nodes. The user accepts before anything becomes confirmed map data.
- Visible AI suggestions are limited to **6 or fewer**.
- When real AI is added, output **must be schema-validated before reaching UI state**, and raw user ideas / prompts / provider responses / tokens must never be logged. Treat user business ideas and prompts as sensitive.
- The right panel stays a Thinking Panel (hypothesis / questions / next action); AI copy stays tentative, evidence-aware, and validation-oriented.

## Scope guardrails

The project is gated on Alpha user evidence (see `docs/16_alpha_evidence_decision.md`). Until the Alpha gate and v0.2 scope reconciliation are complete, **do not** add: real AI calls, auth, billing, database persistence, realtime collaboration, or Markdown export. **Do not** migrate from Vite/local-canvas to Next.js or React Flow without an ADR recording why the current path is insufficient. `src/App.tsx` is acceptable as one file for Alpha, but AI/API/export work should first split it into types, dummy data, components, state, and hypothesis logic.

## Docs and workflow conventions

- `docs/` uses a numeric prefix ordering (`00_executive_summary` → `17_...`); preserve it and read `docs/00`, `docs/02`, `docs/08`, `docs/CHARTER.md` to get oriented. Use lowercase underscore-separated filenames for new docs/CSVs. Keep JSON two-space indented.
- Update `package_manifest.json` whenever you add or remove packaged files.
- This repo is driven by a Charter/agent workflow: `docs/CHARTER.md` is the active plan, `docs/CHARTER.run.log.md` and `.agents/PROJECT.md` log agent actions. Follow `AGENTS.md` for repository-level conventions.
- Use clear, imperative commit messages. Preserve other agents' work — never revert or overwrite changes you did not make.
