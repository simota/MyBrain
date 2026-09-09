SHELL := /bin/sh

NPM := npm
PYTHON := python3
WEB_URL := http://localhost:5173/
API_HEALTH_URL := http://localhost:8787/v1/healthz
STATIC_URL := http://localhost:8000/prototype/static_mockup.html
DATABASE_URL ?= file:./.data/ideamap.dev.db
SQLITE_DB_FILE ?= .data/ideamap.dev.db
IDEAMAP_AUTH_PERSONAL_MODE ?= true
# Personal REST mode requires a token of at least 32 characters. dev-all generates one per run.
# Set IDEAMAP_LOCAL_API_TOKEN and VITE_IDEAMAP_DEV_AUTH_TOKEN to the same value for separate servers.
export IDEAMAP_LOCAL_API_TOKEN
IDEAMAP_ALLOWED_HOSTS ?= localhost,127.0.0.1,[::1]
export IDEAMAP_ALLOWED_HOSTS
VITE_API_BASE_URL ?= http://localhost:8787

.DEFAULT_GOAL := help

.PHONY: help install dev dev-web dev-server dev-desktop dev-all preview build build-web build-server build-desktop test test-web test-server typecheck db-up db-down db-ensure db-validate db-generate db-migrate db-deploy validate-json verify loop-verify loop-status static doctor

help: ## Show available commands.
	@awk 'BEGIN {FS = ":.*## "; printf "MyBrain commands:\n"} /^[a-zA-Z0-9_.-]+:.*## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install workspace dependencies.
	$(NPM) install

dev: dev-web ## Start the web app at http://localhost:5173/.

dev-web: ## Start the Vite web dev server.
	$(NPM) run dev

dev-server: db-ensure ## Start the Rust API dev server; health: http://localhost:8787/v1/healthz.
	@if [ '$(IDEAMAP_AUTH_PERSONAL_MODE)' = true ] && [ "$${#IDEAMAP_LOCAL_API_TOKEN}" -lt 32 ]; then echo 'Set IDEAMAP_LOCAL_API_TOKEN (at least 32 characters), or use make dev-all.'; exit 1; fi
	DATABASE_URL='$(DATABASE_URL)' IDEAMAP_AUTH_PERSONAL_MODE='$(IDEAMAP_AUTH_PERSONAL_MODE)' cargo run --manifest-path apps/server-rs/Cargo.toml

dev-desktop: ## Start the Tauri desktop app.
	$(NPM) run desktop:dev

dev-all: db-ensure ## Start web and API dev servers together.
	@set -e; \
	local_api_token="$${IDEAMAP_LOCAL_API_TOKEN:-$$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')}"; \
	IDEAMAP_LOCAL_API_TOKEN="$$local_api_token" DATABASE_URL='$(DATABASE_URL)' IDEAMAP_AUTH_PERSONAL_MODE='$(IDEAMAP_AUTH_PERSONAL_MODE)' cargo run --manifest-path apps/server-rs/Cargo.toml & server_pid=$$!; \
	VITE_IDEAMAP_DEV_AUTH_TOKEN="$$local_api_token" VITE_API_BASE_URL='$(VITE_API_BASE_URL)' $(NPM) --workspace apps/web run dev & web_pid=$$!; \
	trap 'kill $$server_pid $$web_pid 2>/dev/null || true' INT TERM EXIT; \
	wait $$server_pid $$web_pid

preview: ## Preview the built web app.
	$(NPM) run preview

build: ## Build the web app.
	$(NPM) run build

build-web: ## Build only the web workspace.
	$(NPM) --workspace apps/web run build

build-server: ## Build only the Rust server workspace.
	cargo build --manifest-path apps/server-rs/Cargo.toml

build-desktop: ## Build the Tauri desktop app.
	$(NPM) run desktop:build

test: ## Run all workspace tests.
	$(NPM) test

test-web: ## Run web tests.
	$(NPM) --workspace apps/web test

test-server: ## Run Rust server tests.
	cargo test --manifest-path apps/server-rs/Cargo.toml

typecheck: ## Run Rust server typecheck.
	$(NPM) run typecheck

db-up: ## SQLite persistence uses a local file; no database service is required.
	@echo "SQLite persistence uses $(DATABASE_URL); no database service to start."

db-down: ## SQLite persistence uses a local file; no database service is required.
	@echo "SQLite persistence uses $(DATABASE_URL); no database service to stop."

db-ensure: ## Ensure the default SQLite data directory exists; Rust API applies schema on startup.
	@mkdir -p $$(dirname '$(SQLITE_DB_FILE)')

db-validate: ## Validate the Rust server by compiling it.
	cargo check --manifest-path apps/server-rs/Cargo.toml

db-generate: ## Rust server has no generated database client.
	@echo "Rust server has no generated database client."

db-migrate: ## Rust API applies SQLite schema on startup.
	@mkdir -p $$(dirname '$(SQLITE_DB_FILE)')
	@echo "Rust API applies SQLite schema on startup for $(DATABASE_URL)."

db-deploy: ## Rust API applies SQLite schema on startup.
	@$(MAKE) db-migrate

validate-json: ## Validate package and design token JSON files.
	$(PYTHON) -m json.tool package_manifest.json >/dev/null
	$(PYTHON) -m json.tool apps/web/design_tokens.json >/dev/null

verify: validate-json ## Run the full local verification gate.
	$(NPM) test
	$(NPM) run build
	$(NPM) run typecheck
	git diff --check

loop-verify: ## Run the all-feature loop verification gate.
	bash loops/all-unimplemented-features-codex/verify.sh

loop-status: ## Show all-feature loop recovery status.
	bash loops/all-unimplemented-features-codex/recover.sh status

static: ## Serve the static mockup at http://localhost:8000/prototype/static_mockup.html.
	$(PYTHON) -m http.server 8000

doctor: ## Check required local tools.
	@command -v $(NPM) >/dev/null || { echo "npm is required" >&2; exit 1; }
	@command -v $(PYTHON) >/dev/null || { echo "python3 is required" >&2; exit 1; }
	@command -v git >/dev/null || { echo "git is required" >&2; exit 1; }
	@echo "OK: npm, python3, and git are available"
