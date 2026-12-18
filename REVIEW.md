# Review rules

Rules for reviewing a pull request in this repository, beyond what `make verify` already checks.

## Important

A change to any path in `.github/CODEOWNERS` needs its owner, whatever the diff looks like:

- The gate itself: `Makefile`, `scripts/`, `.github/`, `AGENTS.md`, `CLAUDE.md`, `REVIEW.md`, `knip.json`, `.jscpd.json`, `apps/web/eslint.config.js`, `apps/server-rs/src/architecture_tests.rs`, `contracts/`. Flag any change that loosens a check: a raised budget, a removed target, a new ignore or disable.
- Dependencies: every `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock` and `Package.swift`.
- Authentication and storage: `apps/server-rs/src/auth.rs`, `apps/server-rs/src/db.rs`, the Tauri config and capabilities, the iOS `Info.plist`.

## Not reported

What the gate already fails on: formatting (`fmt-check`), ESLint findings (`lint`), unused code (`dead-code`), duplication (`duplication`), clippy (`clippy`), whitespace (`diff-check`), types and build (`npm run build`, `typecheck`), tests (`npm test`, `test-layout`, `test-ios-integration`, `check-ios-parity`), the manifest (`validate-json`) and API start-up (`smoke`).

## Always checked

- A test deleted or skipped to make the change pass: compare the test counts in the pull request with the base.
- A new `eslint-disable`, `#[allow(` or `@ts-expect-error`: it needs a reason after `--`, and fixing the code under it is preferred.
- A new specification, design or report document: the code is the single source of truth, so the reason belongs in a comment beside the code or in the commit message.
- Raw thinking themes, prompts, provider responses or tokens written to a log.
- An AI write that reaches the UI without passing the server-side validation in `apps/server-rs/src/models.rs`.
