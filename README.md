<h1 align="center">
  <img src="apps/desktop/src-tauri/icons/mybrain-icon.svg" width="72" alt=""><br>
  MyBrain
</h1>

<p align="center">
  <strong>An AI thinking canvas that grows a vague theme into an experiment you can run.</strong><br>
  Write down one thing you are unsure about. Branch it out, question it, and leave with something to test.
</p>

<p align="center">
  <a href="https://github.com/simota/MyBrain/releases/latest">Download for macOS, Windows and Linux</a>
  &nbsp;·&nbsp; <a href="#run">Run from source</a>
  &nbsp;·&nbsp; v0.1 Alpha &nbsp;·&nbsp; MIT
</p>

![A MyBrain map: the theme in the middle, branches for customer, problem, solution, first experiment and revenue, and the Thinking Panel on the right](assets/readme/hero.png)

## Why MyBrain

Most mind-map tools stop when the map looks full. MyBrain is built for what comes after: deciding what to try. A map moves from **diverge** to **critique** to **an experiment** to **action**, and every part of the app serves one of those steps.

- **Start from one sentence.** A new map is a single theme. <kbd>Tab</kbd> adds a child, <kbd>Enter</kbd> a sibling, <kbd>Shift</kbd>+<kbd>Enter</kbd> pastes a whole outline at once.
- **Say what each thought is.** A node can be a customer, problem, solution, revenue, competitor, risk, MVP or learning, so the map shows what is still missing at a glance.
- **Get asked, not told.** The Thinking Panel raises questions about the shape of your tree, and an AI agent can add its own. Nothing is written for you behind your back.
- **Leave with something to run.** Markdown export turns the selected branch and its typed children into an experiment draft.

## One tree, five ways to look at it

The same parent and child data is redrawn, not copied: switch the view when the question changes. The fifth view, free placement, lets you put every card where you like.

| Logic tree | Pyramid | Mandala |
|---|---|---|
| ![The map as a left-to-right logic tree with one column per level](assets/readme/view-logic-tree.png) | ![The map as a pyramid with the theme on top and its supporting branches below](assets/readme/view-pyramid.png) | ![The map as a 3×3 mandala grid around the theme](assets/readme/view-mandala.png) |
| Split a question level by level | Put the conclusion on top of its reasons | Fill the eight cells around an idea |

## A panel for thinking, with AI as a guest

![The Thinking Panel showing two questions from an MCP agent above the Markdown notes of the selected experiment](assets/readme/thinking-panel.png)

The right-hand panel follows the selected node: the path back to the theme, its branches, questions, and a Markdown body with live preview for tables, checklists and notes.

AI is not built into the app. It joins as an **external agent over [MCP](https://modelcontextprotocol.io/)**: connect Claude or another MCP client and it can read the map, add nodes and ask questions. Every write is validated by the local server and capped per call and per map before it reaches the canvas, and the agent's questions are listed in the panel under its name. Connection details are under 「設定」 (Settings) → 「MCP接続」 (MCP connection).

## Yours, on your machine

![The map library with three maps, each showing its main branches, node count and sync state](assets/readme/home.png)

- **Local first.** Maps live in a SQLite file on your computer and stay in sync across the web, desktop and iOS apps of one user.
- **Nothing locked in.** Export to JSON, Markdown, PNG or SVG, and import JSON, including the published [`ideamap.tree.v1`](contracts/tree_import_format.schema.json) tree format.
- **Keyboard all the way.** Add, move, fold, undo and search without leaving the keys; <kbd>?</kbd> lists every shortcut.
- **Twelve themes**, from a plain light and dark to a blackboard and a wall of sticky notes.

| | |
|---|---|
| ![Dark theme](assets/readme/theme-dark.png) | ![Blackboard theme](assets/readme/theme-blackboard.png) |
| ![Sticky-note board theme](assets/readme/theme-sticky.png) | ![Paper theme](assets/readme/theme-paper.png) |

## Status

MyBrain is a **v0.1 Alpha** for one person, not a team tool. The interface is in Japanese. The desktop installers on the [releases page](https://github.com/simota/MyBrain/releases) are not signed or notarized, so your system will ask before opening them. The server's own generation endpoints return fixed sample data; real AI comes only from the MCP agent you connect.

## For developers

The code is the single source of truth: there are no specification or design documents. Behaviour, limits and protections are defined by the implementation and pinned by its tests; the rest of this file only says where things are and how to run them.

### Where things are

| Path | What |
|---|---|
| `apps/web/` | Vite + React web app (`src/`, design tokens in `design_tokens.json`) |
| `apps/server-rs/` | Rust (axum + SQLite) local API: REST `/v1/*`, MCP `POST /mcp`, `/openapi.json` |
| `apps/desktop/` | Tauri desktop shell bundling the web app and the API |
| `apps/ios/` | SwiftUI iOS / iPadOS client; see [apps/ios/README.md](apps/ios/README.md) |
| `contracts/` | Limits, position cases and the tree-import schema shared across implementations |
| `scripts/` | Gate helpers called by `make verify` |
| `assets/readme/` | Screenshots used in this file |

### Run

```bash
npm install
make dev-all          # API on http://localhost:8787 and web on http://localhost:5173 with a per-run token
```

To start them separately, give the API and the web app the same development token:

```bash
IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN=<32+ characters> npm run server:dev
VITE_IDEAMAP_DEV_AUTH_TOKEN=<the same token> npm run dev
```

Desktop app: `npm run desktop:dev`; packaged build: `npm run desktop:build`. iOS: see [apps/ios/README.md](apps/ios/README.md).

### Configuration

| Variable | Read by | Sets |
|---|---|---|
| `IDEAMAP_AUTH_PERSONAL_MODE`, `IDEAMAP_LOCAL_API_TOKEN`, `IDEAMAP_AUTH_PERSONAL_SUBJECT` | API | Personal-mode auth and its token |
| `IDEAMAP_AUTH_TOKEN_SECRET`, `IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER` | API | Signed tokens; trusted-header fallback for development |
| `IDEAMAP_ALLOWED_HOSTS`, `IDEAMAP_CORS_ORIGINS` | API | Accepted Host names and extra Origins |
| `DATABASE_URL`, `PORT` | API | SQLite file (`file:` URL) and listen port |
| `MYBRAIN_MCP_ENABLED`, `MYBRAIN_MCP_TOKEN` | API | Turn on `POST /mcp` and its token |
| `VITE_API_BASE_URL`, `VITE_IDEAMAP_DEV_AUTH_TOKEN` | Web | API address; development token (embedded in the bundle, never for production) |
| `MYBRAIN_DESKTOP_API_PORT`, `IDEAMAP_DESKTOP_API_BIN` | Desktop | API port; API binary override |

What each value is checked against lives in `apps/server-rs/src/auth.rs`, `apps/server-rs/src/main.rs` and `apps/desktop/src-tauri/src/lib.rs`. To connect an MCP client, open 「設定」 (Settings) → 「MCP接続」 (MCP connection) in the app; `tools/list` describes every tool.

### Verify

```bash
make verify
```

The one gate a person, an agent and CI all run. `make help` lists each check it is made of.
