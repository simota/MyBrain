SHELL := /bin/sh

NPM := npm
PYTHON := python3
WEB_URL := http://localhost:5173/
API_HEALTH_URL := http://localhost:8787/v1/healthz
STATIC_URL := http://localhost:8000/prototype/static_mockup.html
DATABASE_URL ?= file:./.data/ideamap.dev.db
SQLITE_DB_FILE ?= apps/server/.data/ideamap.dev.db
IDEAMAP_AUTH_PERSONAL_MODE ?= true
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

dev-server: db-ensure ## Start the API dev server; health: http://localhost:8787/v1/healthz.
	DATABASE_URL='$(DATABASE_URL)' IDEAMAP_AUTH_PERSONAL_MODE='$(IDEAMAP_AUTH_PERSONAL_MODE)' $(NPM) --workspace apps/server run dev

dev-desktop: ## Start the Tauri desktop app.
	$(NPM) run desktop:dev

dev-all: db-ensure ## Start web and API dev servers together.
	@set -e; \
	DATABASE_URL='$(DATABASE_URL)' IDEAMAP_AUTH_PERSONAL_MODE='$(IDEAMAP_AUTH_PERSONAL_MODE)' $(NPM) --workspace apps/server run dev & server_pid=$$!; \
	VITE_API_BASE_URL='$(VITE_API_BASE_URL)' $(NPM) --workspace apps/web run dev & web_pid=$$!; \
	trap 'kill $$server_pid $$web_pid 2>/dev/null || true' INT TERM EXIT; \
	wait $$server_pid $$web_pid

preview: ## Preview the built web app.
	$(NPM) run preview

build: ## Build the web app.
	$(NPM) run build

build-web: ## Build only the web workspace.
	$(NPM) --workspace apps/web run build

build-server: ## Build only the server workspace.
	$(NPM) --workspace apps/server run build

build-desktop: ## Build the Tauri desktop app.
	$(NPM) run desktop:build

test: ## Run all workspace tests.
	$(NPM) test

test-web: ## Run web tests.
	$(NPM) --workspace apps/web test

test-server: ## Run server tests.
	$(NPM) --workspace apps/server test

typecheck: ## Run server typecheck.
	$(NPM) run typecheck

db-up: ## SQLite persistence uses a local file; no database service is required.
	@echo "SQLite persistence uses $(DATABASE_URL); no database service to start."

db-down: ## SQLite persistence uses a local file; no database service is required.
	@echo "SQLite persistence uses $(DATABASE_URL); no database service to stop."

db-ensure: ## Create the default SQLite database when it does not exist.
	@if [ -f '$(SQLITE_DB_FILE)' ]; then \
		echo "SQLite database exists at $(SQLITE_DB_FILE); skipping migration deploy."; \
	else \
		$(MAKE) db-deploy; \
	fi

db-validate: ## Validate the Prisma schema.
	$(NPM) --workspace apps/server run db:validate

db-generate: ## Generate Prisma Client.
	$(NPM) --workspace apps/server run db:generate

db-migrate: ## Apply Prisma migrations to the configured DATABASE_URL.
	DATABASE_URL='$(DATABASE_URL)' $(NPM) --workspace apps/server run db:migrate

db-deploy: ## Deploy committed Prisma migrations to the configured DATABASE_URL.
	DATABASE_URL='$(DATABASE_URL)' $(NPM) --workspace apps/server run db:deploy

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
