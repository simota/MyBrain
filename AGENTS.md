# Repository Guidelines

## Project Structure & Module Organization

This repository contains the MyBrain local-first application. The code is the single source of truth: there are no separate specification or design documents, so behaviour is defined by the implementation and pinned by its tests. Application code lives under `apps/`: `apps/web` for the Vite/React UI, `apps/server-rs` for the Rust (axum + rusqlite/SQLite) local API, `apps/desktop` for the Tauri shell, and `apps/ios` for the SwiftUI client. Data shared across implementations (shared limits, position cases and the published tree-import schema) lives in `contracts/`. Update `package_manifest.json` whenever adding or removing packaged files: every tracked file except top-level dotfiles and dot-directories and the manifest itself.

## Build, Test, and Development Commands

Use the checked-in npm workspace scripts:

- `npm install` installs workspace dependencies.
- `npm run dev` starts the Vite web app.
- `npm run server:dev` starts the Rust (axum) local API on `http://localhost:8787` (`cargo run --manifest-path apps/server-rs/Cargo.toml`).
- `npm run desktop:dev` starts the Tauri desktop app.
- `npm run build` builds the web app.
- `npm test` runs the web Vitest suite and the Rust (`cargo test`) server suite.
- `npm run typecheck` runs `cargo check` on the Rust server.
- `make validate-json` validates `package_manifest.json` and `apps/web/design_tokens.json` as JSON and checks that the manifest lists exactly the packaged files.
- `make verify` runs the full local gate (`validate-json`, `fmt-check` (rustfmt on the API server, desktop shell and layout Wasm crate), `lint` (ESLint on `apps/web/src`: React hook rules, and a disable comment that suppresses nothing fails, and no function may exceed complexity 111), `dead-code` (knip: unused files, exports and dependencies), `duplication` (jscpd: copy-pasted code across the apps over 1.5% fails), `diff-check` (whitespace errors in everything not yet on `origin/main`, or on `DIFF_BASE` when set), `npm test`, `npm run build`, `npm run typecheck`, `clippy` (server and layout Wasm crate, warnings fail), `test-layout` (the Wasm crate's Rust tests), `smoke` (`scripts/smoke-server.sh` starts the API on a scratch database and checks health and auth; its log is `.verify/smoke-server.log`), `check-ios-parity`, `test-ios-integration` (the iOS suite including its contract tests against a real API) when Swift is installed). CI (`.github/workflows/verify.yml`) runs the same gate with Swift and keeps `.verify/` as the `verify-output` artifact when it fails.
- Rules shared by the server, web and iOS have one case file in `contracts/` that all three test suites read (node positions: `contracts/node_position_cases.json`; draft limits and enums: `contracts/draft_limits.json`). Change the cases first, then each implementation. `contracts/tree_import_format.schema.json` is the published tree-import schema; the web tests keep it in step with the importer.
- Pushing a tag `vX.Y.Z` that equals the version in `apps/desktop/src-tauri/tauri.conf.json` runs `.github/workflows/release.yml`: it builds the desktop app with the API bundled for Linux (`.deb`, `.AppImage`), macOS on Apple silicon (`.dmg`) and Windows (`.exe`, `.msi`) and attaches them to a draft GitHub Release. The installers are not signed or notarized. A pull request that changes `apps/desktop/` or the workflow builds them without releasing.
- `git status --short` checks the working tree before and after edits.

## Coding Style & Naming Conventions

Use repository terminology such as “AI contribution via MCP,” “thinking panel,” and “thought experiment.” Keep JSON formatted with two-space indentation. Record why a piece of code is the way it is in a comment next to it or in the commit message, not in a separate document.

## Testing Guidelines

Automated tests exist for the web app (Vitest), the Rust server (`cargo test`) and the iOS logic (`swift test`). For implementation changes, run the narrowest relevant suite and prefer `npm test` before handoff when feasible. For JSON edits and added or removed files, run `make validate-json`.

## Commit & Pull Request Guidelines

Use clear, imperative messages that say why the change was made. Pull requests should summarize the change, note validation performed, and include screenshots when the UI changes. `REVIEW.md` lists what a reviewer must check beyond the gate, and `.github/CODEOWNERS` the paths whose change needs the owner.

## Security & Configuration Tips

Treat user thinking themes and AI prompts as sensitive product material. Do not add secrets, API keys, private customer data, or vendor credentials to this repository. Document required environment variables (for example the Rust server's `IDEAMAP_AUTH_*` and `MYBRAIN_MCP_*` settings) in `README.md` and the `Makefile` rather than committing real values.
