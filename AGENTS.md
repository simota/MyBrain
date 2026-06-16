# Repository Guidelines

## Project Structure & Module Organization

This repository is a design package for IdeaMap Studio, not a compiled application. Keep product and implementation documentation in `docs/`, following the existing numeric order (`00_...` through `13_...`) so readers can move from strategy to handoff. Store visual references in `assets/`; `assets/ui_v2_refined_mindmap.png` is the current design direction. Keep planning data in `backlog/`, reusable AI prompt material in `prompts/`, and the static UI reference in `prototype/static_mockup.html`. Update `package_manifest.json` whenever adding or removing packaged files.

## Build, Test, and Development Commands

There is no package manager or build pipeline checked in. Use lightweight validation commands:

- `python3 -m json.tool package_manifest.json` validates the package manifest.
- `python3 -m json.tool design_tokens.json` validates design token JSON.
- `python3 -m http.server 8000` serves the repository so `prototype/static_mockup.html` can be reviewed at `http://localhost:8000/prototype/static_mockup.html`.
- `git status --short` checks the working tree before and after edits.

## Coding Style & Naming Conventions

Markdown documents should use concise headings, short paragraphs, and repository terminology such as “ghost node,” “thinking panel,” and “business hypothesis.” Preserve the numeric documentation prefix pattern in `docs/`. Use lowercase, descriptive, underscore-separated filenames for new docs and CSVs. Keep JSON formatted with two-space indentation. For HTML prototypes, keep styles local unless a real app scaffold is introduced.

## Testing Guidelines

No automated test suite exists yet. For documentation changes, verify links, file references, and the recommended reading order in `README.md`. For JSON edits, run the validation commands above. For prototype changes, open the static mockup in a browser and check desktop layout, Japanese text rendering, and alignment against the design assets.

## Commit & Pull Request Guidelines

Git history currently has only an initial generic commit, so use clear, imperative messages going forward, for example `Update MVP scope documentation` or `Refine static mockup layout`. Pull requests should summarize the change, list affected docs or assets, note validation performed, and include screenshots when `prototype/` or `assets/` changes.

## Security & Configuration Tips

Treat user business ideas and AI prompts as sensitive product material. Do not add secrets, API keys, private customer data, or vendor credentials to this repository. If future implementation code is added, document required environment variables in an example file rather than committing real values.
