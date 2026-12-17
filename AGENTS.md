# Repository Guidelines

## Project Structure & Module Organization

This repository contains the MyBrain design package and the current local-first application implementation. Keep product and implementation documentation in `docs/`, following the existing numeric order where applicable so readers can move from strategy to handoff. Application code lives under `apps/`: `apps/web` for the Vite/React UI, `apps/server-rs` for the Rust (axum + rusqlite/SQLite) local API, and `apps/desktop` for the Tauri shell. Store visual references in `assets/`; `assets/ui_v2_refined_mindmap.png` is the current design direction. Keep planning data in `backlog/`, reusable AI prompt material in `prompts/`, and the static UI reference in `prototype/static_mockup.html`. Update `package_manifest.json` whenever adding or removing packaged files: every tracked file except top-level dotfiles and dot-directories (`.agents/`), `loops/`, and the manifest itself.

## Build, Test, and Development Commands

Use the checked-in npm workspace scripts for application validation and lightweight commands for document/package validation:

- `npm install` installs workspace dependencies.
- `npm run dev` starts the Vite web app.
- `npm run server:dev` starts the Rust (axum) local API on `http://localhost:8787` (`cargo run --manifest-path apps/server-rs/Cargo.toml`).
- `npm run desktop:dev` starts the Tauri desktop app.
- `npm run build` builds the web app.
- `npm test` runs the web Vitest suite and the Rust (`cargo test`) server suite.
- `npm run typecheck` runs `cargo check` on the Rust server.
- `make validate-json` validates `package_manifest.json` and `apps/web/design_tokens.json` as JSON and checks that the manifest lists exactly the packaged files.
- `make verify` runs the full local gate (`validate-json`, `npm test`, `npm run build`, `npm run typecheck`, `check-ios-parity`, `test-ios` when Swift is installed, `git diff --check`). CI (`.github/workflows/verify.yml`) runs the same gate with Swift.
- Rules shared by the server, web and iOS have one written contract and one case file that all three test suites read (node positions: `docs/specs/node_position_contract.md` and `node_position_cases.json`; draft limits and enums: `docs/specs/draft_limits.json`). Change the contract and the cases first.
- `python3 -m http.server 8000` serves the repository so `prototype/static_mockup.html` can be reviewed at `http://localhost:8000/prototype/static_mockup.html`.
- `git status --short` checks the working tree before and after edits.

## Coding Style & Naming Conventions

Markdown documents should use concise headings, short paragraphs, and repository terminology such as “AI contribution via MCP,” “thinking panel,” and “thought experiment.” Preserve the numeric documentation prefix pattern in `docs/`. Use lowercase, descriptive, underscore-separated filenames for new docs and CSVs. Keep JSON formatted with two-space indentation. For HTML prototypes, keep styles local unless a real app scaffold is introduced.

## Testing Guidelines

Automated tests exist for the web app (Vitest) and the Rust server (`cargo test`). For implementation changes, run the narrowest relevant suite (Vitest for `apps/web`, `cargo test` for `apps/server-rs`) and prefer `npm test` before handoff when feasible. For documentation changes, verify links, file references, and the recommended reading order in `README.md`. For JSON edits and added or removed files, run `make validate-json`. For prototype changes, open the static mockup in a browser and check desktop layout, Japanese text rendering, and alignment against the design assets.

## Commit & Pull Request Guidelines

Git history currently has only an initial generic commit, so use clear, imperative messages going forward, for example `Update MVP scope documentation` or `Refine static mockup layout`. Pull requests should summarize the change, list affected docs or assets, note validation performed, and include screenshots when `prototype/` or `assets/` changes.

## Security & Configuration Tips

Treat user thinking themes and AI prompts as sensitive product material. Do not add secrets, API keys, private customer data, or vendor credentials to this repository. Document required environment variables (for example the Rust server's `IDEAMAP_AUTH_*` and `MYBRAIN_MCP_*` settings) in `README.md` and the `Makefile` rather than committing real values.
