import { execFileSync, execSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, '..');
const appsDir = path.resolve(desktopDir, '..');
const serverDir = path.join(appsDir, 'server-rs');
const webDir = path.join(appsDir, 'web');
const srcTauriDir = path.join(desktopDir, 'src-tauri');
const stagedServerDir = path.join(srcTauriDir, 'staged', 'server-rs');
const serverBinary = process.platform === 'win32' ? 'ideamap-server.exe' : 'ideamap-server';
const builtServerBinary = path.join(serverDir, 'target', 'release', serverBinary);
const stagedServerBinary = path.join(stagedServerDir, serverBinary);

function run(command, args, options = {}) {
  execFileSync(command, args, {
    cwd: desktopDir,
    stdio: 'inherit',
    ...options,
  });
}

run('cargo', ['build', '--release', '--manifest-path', path.join(serverDir, 'Cargo.toml')]);
execSync('npm run build', { cwd: webDir, stdio: 'inherit' });

if (!existsSync(builtServerBinary)) {
  throw new Error(`Expected Rust local API binary was not found at ${builtServerBinary}`);
}

mkdirSync(stagedServerDir, { recursive: true });
for (const staleBinary of ['ideamap-server', 'ideamap-server.exe']) {
  rmSync(path.join(stagedServerDir, staleBinary), { force: true });
}

copyFileSync(builtServerBinary, stagedServerBinary);
if (process.platform !== 'win32') {
  chmodSync(stagedServerBinary, 0o755);
}

console.log(`Staged desktop local API resource: ${stagedServerBinary}`);
