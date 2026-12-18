SHELL := /bin/sh

NPM := npm
PYTHON := python3
# The dev targets run the API in personal mode, which needs IDEAMAP_LOCAL_API_TOKEN (the API checks
# its length at startup). dev-all generates one per run; for dev-server, set IDEAMAP_LOCAL_API_TOKEN
# and pass the same value to the web app as VITE_IDEAMAP_DEV_AUTH_TOKEN.
IDEAMAP_AUTH_PERSONAL_MODE ?= true

.DEFAULT_GOAL := help

.PHONY: help install dev dev-server dev-desktop dev-all preview build build-server build-desktop test test-web test-server test-ios test-ios-integration check-ios-parity typecheck validate-json fmt-check lint dead-code duplication clippy test-layout diff-check smoke verify doctor

help: ## Show available commands.
	@awk 'BEGIN {FS = ":.*## "; printf "MyBrain commands:\n"} /^[a-zA-Z0-9_.-]+:.*## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install workspace dependencies.
	$(NPM) install

dev: ## Start the Vite web dev server at http://localhost:5173/.
	$(NPM) run dev

dev-server: ## Start the Rust API dev server; health: http://localhost:8787/v1/healthz.
	IDEAMAP_AUTH_PERSONAL_MODE='$(IDEAMAP_AUTH_PERSONAL_MODE)' cargo run --manifest-path apps/server-rs/Cargo.toml

dev-desktop: ## Start the Tauri desktop app.
	$(NPM) run desktop:dev

dev-all: ## Start web and API dev servers together.
	@set -e; \
	local_api_token="$${IDEAMAP_LOCAL_API_TOKEN:-$$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')}"; \
	IDEAMAP_LOCAL_API_TOKEN="$$local_api_token" IDEAMAP_AUTH_PERSONAL_MODE='$(IDEAMAP_AUTH_PERSONAL_MODE)' cargo run --manifest-path apps/server-rs/Cargo.toml & server_pid=$$!; \
	VITE_IDEAMAP_DEV_AUTH_TOKEN="$$local_api_token" $(NPM) --workspace apps/web run dev & web_pid=$$!; \
	trap 'kill $$server_pid $$web_pid 2>/dev/null || true' INT TERM EXIT; \
	wait $$server_pid $$web_pid

preview: ## Preview the built web app.
	$(NPM) run preview

build: ## Build the web app.
	$(NPM) run build

build-server: ## Build the Rust API server.
	cargo build --manifest-path apps/server-rs/Cargo.toml

build-desktop: ## Build the Tauri desktop app.
	$(NPM) run desktop:build

test: ## Run the web (Vitest) and Rust server (cargo) tests.
	$(NPM) test

test-web: ## Run web tests.
	$(NPM) --workspace apps/web test

test-server: ## Run Rust server tests.
	cargo test --manifest-path apps/server-rs/Cargo.toml

typecheck: ## Check the Rust server compiles (cargo check).
	$(NPM) run typecheck

validate-json: ## Validate JSON files and that package_manifest.json lists exactly the packaged files.
	$(PYTHON) -m json.tool package_manifest.json >/dev/null
	$(PYTHON) -m json.tool apps/web/design_tokens.json >/dev/null
	@# Packaged = every tracked file except top-level dotfiles and dot-directories and the manifest itself.
	@git ls-files | $(PYTHON) -c 'import json, sys; tracked = {p for p in sys.stdin.read().split() if not p.startswith(".") and p != "package_manifest.json"}; listed = set(json.load(open("package_manifest.json"))["files"]); diff = sorted(tracked ^ listed); sys.exit("package_manifest.json is out of date:\n" + "\n".join(("missing: " if p in tracked else "untracked: ") + p for p in diff)) if diff else None'

test-ios: ## Run the iOS logic tests (needs a Swift toolchain; Linux works).
	cd apps/ios/MyBrainKit && swift test

test-ios-integration: ## Run the iOS tests including the contract tests against a real API on a scratch database.
	sh apps/ios/scripts/run_integration_tests.sh

check-ios-parity: ## Regenerate the iOS parity fixtures from the web code and fail if they changed.
	npx vitest run --config apps/ios/scripts/parity/vitest.config.ts
	@git diff --exit-code --stat -- apps/ios/MyBrainKit/Tests/MyBrainKitTests/Fixtures || { echo "iOS parity fixtures are stale: commit the regenerated files and fix the Swift ports until 'make test-ios' passes." >&2; exit 1; }

fmt-check: ## Check Rust formatting of the API server, the desktop shell and the layout Wasm crate.
	cargo fmt --manifest-path apps/server-rs/Cargo.toml --check
	cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
	cargo fmt --manifest-path apps/web/wasm/canvas_layout/Cargo.toml --check

lint: ## Lint the web app with ESLint (React hook rules; unused disable comments fail).
	$(NPM) --workspace apps/web run lint

dead-code: ## Find unused files, exports and dependencies in the npm workspaces with knip.
	$(NPM) run dead-code

duplication: ## Fail when copy-pasted code across the apps exceeds the budget in .jscpd.json.
	$(NPM) run duplication

clippy: ## Lint the API server and the layout Wasm crate with clippy; any warning fails.
	cargo clippy --manifest-path apps/server-rs/Cargo.toml --all-targets -- -D warnings
	cargo clippy --manifest-path apps/web/wasm/canvas_layout/Cargo.toml --all-targets -- -D warnings

test-layout: ## Run the layout Wasm crate's Rust tests.
	cargo test --manifest-path apps/web/wasm/canvas_layout/Cargo.toml

diff-check: ## Check whitespace errors in everything not yet on DIFF_BASE (default: the merge base with origin/main).
	@base='$(DIFF_BASE)'; \
	if [ -z "$$base" ] || ! git cat-file -e "$$base^{commit}" 2>/dev/null; then \
	  base=$$(git merge-base HEAD origin/main 2>/dev/null || true); \
	fi; \
	if [ -z "$$base" ]; then echo "NOTE: no origin/main and no DIFF_BASE, so only uncommitted changes are checked for whitespace errors." >&2; base=HEAD; fi; \
	echo "git diff --check $$base"; \
	git diff --check "$$base"

smoke: ## Start the API on a scratch database and check health and auth; log in .verify/smoke-server.log.
	sh scripts/smoke-server.sh

verify: validate-json fmt-check lint dead-code duplication diff-check ## Run the full local verification gate (iOS tests too when Swift is installed).
	$(NPM) test
	$(NPM) run build
	$(NPM) run typecheck
	$(MAKE) clippy
	$(MAKE) test-layout
	$(MAKE) smoke
	$(MAKE) check-ios-parity
	@if command -v swift >/dev/null 2>&1; then $(MAKE) test-ios-integration; else echo "NOTE: swift not found, so the iOS tests (make test-ios-integration) did NOT run; CI runs them." >&2; fi

doctor: ## Check required local tools.
	@command -v $(NPM) >/dev/null || { echo "npm is required" >&2; exit 1; }
	@command -v $(PYTHON) >/dev/null || { echo "python3 is required" >&2; exit 1; }
	@command -v git >/dev/null || { echo "git is required" >&2; exit 1; }
	@echo "OK: npm, python3, and git are available"
