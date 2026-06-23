import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(__dirname, '..');
const source = resolve(appRoot, 'wasm/canvas_layout/target/wasm32-unknown-unknown/release/canvas_layout.wasm');
const destination = resolve(appRoot, 'src/wasm/canvas_layout.wasm');

await mkdir(dirname(destination), { recursive: true });
await copyFile(source, destination);
console.log(`copied ${source} -> ${destination}`);
