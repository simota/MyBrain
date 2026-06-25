// Stage the local API server's production dependency closure so the packaged
// Tauri app can `node dist/index.js` from its own Resources directory.
//
// The repo is an npm workspace with a hoisted root node_modules. A packaged
// .app installed outside the repo (e.g. /Applications) has no node_modules to
// walk up to, so the bundled server crashes with ERR_MODULE_NOT_FOUND. We copy
// the resolved production closure from the root node_modules — reusing the
// already-built better-sqlite3 native binding and the generated Prisma client —
// into a staging dir that tauri.conf.json bundles as `server/node_modules`.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../../..");
const rootNodeModules = path.join(repoRoot, "node_modules");
const stageDir = path.join(scriptDir, "..", "src-tauri", "server-runtime");
const stageNodeModules = path.join(stageDir, "node_modules");

function productionDependencyPaths() {
  const output = execFileSync(
    "npm",
    ["ls", "--omit=dev", "--all", "--parseable", "--workspace", "apps/server"],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${rootNodeModules}${path.sep}`))
    // The workspace package itself symlinks back to apps/server — never bundle it.
    .filter((line) => line !== path.join(rootNodeModules, "ideamap-backend"));
}

// Skip nested node_modules during a package copy; each nested dependency is
// listed separately and placed at its own resolved location.
function excludeNestedModules(src) {
  return !src.split(path.sep).includes("node_modules") || src === rootNodeModules
    ? true
    : !path.relative(rootNodeModules, src).includes(`${path.sep}node_modules${path.sep}`);
}

function copyPackage(absSource) {
  const rel = path.relative(repoRoot, absSource);
  const dest = path.join(stageDir, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(absSource, dest, {
    recursive: true,
    dereference: true,
    filter: (src) => excludeNestedModules(src),
  });
}

rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageNodeModules, { recursive: true });

const packages = productionDependencyPaths();
for (const absSource of packages) {
  copyPackage(absSource);
}

// Prisma's generated client output dir (legacy `.prisma/client`), copied when present.
const dotPrisma = path.join(rootNodeModules, ".prisma");
if (existsSync(dotPrisma)) {
  cpSync(dotPrisma, path.join(stageNodeModules, ".prisma"), { recursive: true, dereference: true });
}

console.log(`Staged ${packages.length} production packages into ${stageNodeModules}`);
