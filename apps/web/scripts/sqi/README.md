# SQI measurement scripts

Reproducible quality measurements of the web app (accessibility, layout, focus, performance and dependency structure). They are not part of the
build or test gates and add no dependency to the workspace.

```sh
npm run build
(cd apps/web && npx vite preview --port 4173 --strictPort &)
# axe-core is installed outside the repo on purpose (measurement-only tool)
npm install --prefix /tmp/sqi-tools axe-core@4.10.2
AXE_CORE_PATH=/tmp/sqi-tools/node_modules/axe-core/axe.min.js SQI_OUT_DIR=/tmp/sqi-out \
  node apps/web/scripts/sqi/measure.cjs after      # screens, axe, layout, focus, perf
node apps/web/scripts/sqi/deps.cjs apps/web/src    # cycles, layer violations, fan-in/out
node apps/web/scripts/sqi/codemetrics.cjs apps/web # long functions, test coverage by file, DOM queries
SQI_BASE_URL=http://localhost:4173/ node apps/web/scripts/sqi/kbdtasks.cjs  # keyboard-only completion of the 6 U1 tasks
```

`measure.cjs` needs Playwright with a Chromium binary (`require('playwright')`). It blocks
`localhost:8787`, so results reflect the local-first behaviour without the Rust backend.

To compare against an older commit, build it in a separate worktree (`git worktree add <dir> <sha>`,
symlink the root `node_modules`), serve it on another port and pass that URL as `SQI_BASE_URL`.
