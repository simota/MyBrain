// End-to-end benchmark: production web build + real Rust backend + headless Chrome.
//
//   npm run build && npm run server:build -- --release
//   node apps/web/bench/e2e/run.mjs [--dist DIR] [--profile medium|large|limit] [--runs 5] [--cpu 1] [--out FILE]
//
// Every run starts from an empty database and an empty browser profile. Each step drives real input events
// and is checked against the visible page and the stored map, so a step that did not finish fails the run.
// Latency = input event timestamp to the end of the first frame showing the response. `cpuMs` = main-thread
// time for the whole step *including* the saving it causes, so work moved to later still counts.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, loadavg, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { launchChrome } from './cdp.mjs';
import { makeDraft } from './dataset.mjs';

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));
const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({ options: {
  dist: { type: 'string', default: resolve(here, '../../dist') },
  server: { type: 'string', default: resolve(here, '../../../server-rs/target/release/ideamap-server') },
  profile: { type: 'string', default: 'large' },
  runs: { type: 'string', default: '5' },
  cpu: { type: 'string', default: '1' },
  library: { type: 'string', default: '6' },
  out: { type: 'string' },
} });
const TOKEN = 'benchmark-only-token-0123456789abcdef';
const TITLE_TYPED = 'あいうえおかきくけこさしすせそたちつてとなにぬねの';
const BODY_TYPED = 'abcdefghijklmnopqrstuvwxyzアイウエオカキクケコ';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };

// Runs in the page before the app. Times the armed input and counts storage writes.
function instrument() {
  let armed = null;
  let painted = null;
  const start = (event) => {
    if (!armed || event.type !== armed) return;
    armed = null;
    const t0 = event.timeStamp;
    const frames = [];
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => painted(performance.now() - t0, frames);
      channel.port2.postMessage(0);
    });
  };
  for (const type of ['keydown', 'input', 'click', 'pointerdown', 'pointerup']) addEventListener(type, start, true);
  const bench = globalThis.__bench = {
    arm(type) { armed = type; bench.result = new Promise((done) => { painted = done; }); },
    storage: { calls: 0, chars: 0, failures: 0 },
    frames: [],
    watchFrames() {
      bench.frames = [];
      let last = performance.now();
      const tick = (now) => {
        if (!bench.watching) return;
        bench.frames.push(now - last);
        last = now;
        requestAnimationFrame(tick);
      };
      bench.watching = true;
      requestAnimationFrame(tick);
    },
    until(check, timeout = 60_000) {
      return new Promise((done, fail) => {
        const from = performance.now();
        const poll = () => {
          const value = check();
          if (value) {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => done(performance.now());
            requestAnimationFrame(() => channel.port2.postMessage(0));
          } else if (performance.now() - from > timeout) fail(new Error(`timeout: ${check}`));
          else requestAnimationFrame(poll);
        };
        poll();
      });
    },
  };
  const { setItem } = Storage.prototype;
  Storage.prototype.setItem = function (key, value) {
    bench.storage.calls += 1;
    bench.storage.chars += value.length;
    try { return setItem.call(this, key, value); } catch (error) { bench.storage.failures += 1; throw error; }
  };
}

const KEYS = {
  ArrowRight: 39, ArrowLeft: 37, ArrowUp: 38, ArrowDown: 40, Tab: 9, Enter: 13, Escape: 27, F2: 113, z: 90,
};

async function oneRun(chrome, origin, profile) {
  const directory = await mkdtemp(join(tmpdir(), 'mybrain-bench-db-'));
  const server = spawn(args.server, [], {
    env: { PATH: process.env.PATH, PORT: '0', DATABASE_URL: `file:${join(directory, 'bench.db')}`,
      IDEAMAP_AUTH_PERSONAL_MODE: 'true', IDEAMAP_LOCAL_API_TOKEN: TOKEN, IDEAMAP_CORS_ORIGINS: origin, IDEAMAP_DESKTOP_MODE: 'true' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  process.once('exit', () => server.kill('SIGKILL'));
  const { port } = await new Promise((done, fail) => { server.stdout.once('data', (line) => done(JSON.parse(line))); server.once('exit', (code) => fail(new Error(`server exited ${code}`))); });
  const api = async (path, init) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    return response.json();
  };
  const steps = {};
  let openPage;
  try {
    // The map under test plus a library of other maps, the way a returning user has them.
    const title = `ベンチ ${profile}`;
    const libraryProfile = profile === 'limit' ? 'large' : profile;
    for (let index = 1; index < Number(args.library); index += 1) {
      await api('/v1/maps:import-local-draft', { method: 'POST', body: JSON.stringify({ draft: makeDraft(libraryProfile, `他のマップ ${index}`, index + 1) }) });
    }
    const draft = makeDraft(profile, title);
    const { map_id: mapId } = await api('/v1/maps:import-local-draft', { method: 'POST', body: JSON.stringify({ draft }) });
    const storedMap = async () => JSON.stringify(await api(`/v1/maps/${mapId}`));
    const savedWhen = async (text) => {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        if ((await storedMap()).includes(text)) return;
        await sleep(50);
      }
      throw new Error(`not saved: ${text} (${await evaluate("document.querySelector('.sync-status').textContent")})`);
    };

    const page = openPage = await chrome.newPage();
    const { call, evaluate } = page;
    await call('Page.enable');
    await call('Performance.enable', { timeDomain: 'threadTicks' });
    await call('Emulation.setCPUThrottlingRate', { rate: Number(args.cpu) });
    await call('Emulation.setFocusEmulationEnabled', { enabled: true });
    await call('Page.addScriptToEvaluateOnNewDocument', {
      source: `(${instrument})(); window.__IDEAMAP_DESKTOP__ = ${JSON.stringify({ desktopMode: true, apiBaseUrl: `http://127.0.0.1:${port}`, apiToken: TOKEN, mcp: { enabled: false } })};${process.env.BENCH_CSS ? `addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = ${JSON.stringify(process.env.BENCH_CSS)}; document.head.append(style); });` : ''}`,
    });
    const metrics = async () => Object.fromEntries((await call('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    // Runs `work`, waits until the app has gone quiet, and returns the main-thread time it all took.
    const measured = async (name, work, quiet = 900) => {
      if (process.env.BENCH_DEBUG) console.error(new Date().toISOString(), name);
      const before = await metrics();
      const storage = await evaluate('({...__bench.storage})');
      // BENCH_CPUPROFILE=select writes select.cpuprofile next to --out, for attributing a step's cost.
      const profiling = process.env.BENCH_CPUPROFILE?.split(',').includes(name);
      if (profiling) { await call('Profiler.enable'); await call('Profiler.setSamplingInterval', { interval: 200 }); await call('Profiler.start'); }
      // BENCH_TRACE=zoom writes zoom.trace.json the same way, for style, layout, paint and raster work.
      const tracing = process.env.BENCH_TRACE?.split(',').includes(name);
      const events = [];
      if (tracing) {
        page.on('Tracing.dataCollected', ({ value }) => events.push(...value));
        await call('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'cc', 'gpu', 'viz',
          // Says what caused each restyle and relayout, but makes both several times slower: for causes, not for durations.
          ...(process.env.BENCH_TRACE_CAUSES ? ['disabled-by-default-devtools.timeline.invalidationTracking'] : [])] } });
      }
      const from = performance.now();
      const result = await work();
      const wallMs = performance.now() - from;
      if (tracing) {
        const complete = new Promise((done) => page.on('Tracing.tracingComplete', done));
        await call('Tracing.end');
        await complete;
        await writeFile(join(dirname(args.out ?? './x'), `${name}.trace.json`), JSON.stringify(events));
      }
      if (profiling) await writeFile(join(dirname(args.out ?? './x'), `${name}.cpuprofile`), JSON.stringify((await call('Profiler.stop')).profile));
      await sleep(quiet * Math.max(1, Number(args.cpu) / 2));
      const after = await metrics();
      const written = await evaluate('({...__bench.storage})');
      const ms = (key) => (after[key] - before[key]) * 1000;
      steps[name] = { ...result, wallMs, cpuMs: ms('TaskDuration'), scriptMs: ms('ScriptDuration'), layoutMs: ms('LayoutDuration') + ms('RecalcStyleDuration'),
        storageMChars: (written.chars - storage.chars) / 1e6, storageFailures: written.failures - storage.failures };
    };
    const key = async (name, modifiers = 0) => {
      const event = { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, windowsVirtualKeyCode: KEYS[name], modifiers };
      await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    };
    const armedInput = async (type, input) => {
      await evaluate(`void __bench.arm(${JSON.stringify(type)})`);
      await input();
      return evaluate(`Promise.race([__bench.result, new Promise((_, fail) => setTimeout(() => fail(new Error('no ${type} event; focus is on ' + document.activeElement?.outerHTML.slice(0, 200))), 10_000))])`);
    };
    const mouse = (type, x, y, extra = {}) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    const centerOf = (selector) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const count = () => evaluate("document.querySelectorAll('.map-node').length");
    const selected = () => evaluate("document.querySelector('.map-node[aria-pressed=true]').dataset.nodeId");
    const expect = (condition, message) => { if (!condition) throw new Error(`check failed: ${message}`); };
    // Feeds one move per frame like a real pointer and reports the frame intervals it achieved.
    const stream = async (moves, send) => {
      await evaluate('__bench.watchFrames()');
      for (let index = 0; index < moves; index += 1) await send(index);
      const frames = await evaluate('(__bench.watching = false, __bench.frames.slice(1))');
      return { samples: frames, events: moves };
    };

    // First visit: everything comes from the backend.
    await call('Page.navigate', { url: origin });
    await evaluate(`__bench.until(() => document.querySelectorAll('.canvas-card-open').length === ${Number(args.library)})`);
    await sleep(1500);

    // Start of a returning user: local records are read, then compared with the backend.
    const starts = [];
    for (let index = 0; index < 5; index += 1) {
      // A plain reload: leaving through another page parks the old one, with its event stream, in the
      // back/forward cache, and six of those use up the browser's connections to the backend.
      await evaluate('globalThis.__stale = true');
      await call('Page.reload');
      while (await evaluate('globalThis.__stale === true').catch(() => true)) await sleep(5);
      starts.push(await evaluate(`__bench.until(() => document.querySelectorAll('.canvas-card-open').length === ${Number(args.library)})`));
      await sleep(400);
    }
    steps.startup = { samples: starts };

    const openSelector = `.canvas-card-open[aria-label="${title} を開く"]`;
    const opens = [];
    await measured('open', async () => {
      for (let index = 0; index < 4; index += 1) {
        await evaluate(`document.querySelector(${JSON.stringify(openSelector)}).scrollIntoView({ block: 'center' })`);
        const at = await centerOf(openSelector);
        const from = await evaluate('performance.now()');
        await mouse('mousePressed', at.x, at.y);
        await mouse('mouseReleased', at.x, at.y);
        opens.push(await evaluate(`__bench.until(() => document.querySelectorAll('.map-node').length === ${draft.nodes.length} && document.querySelector('.canvas').dataset.zoom !== '1')`) - from);
        await sleep(600);
        if (index < 3) {
          await evaluate("document.querySelector('.top-bar button').click()");
          await evaluate(`__bench.until(() => document.querySelector(${JSON.stringify(openSelector)}))`);
          await sleep(300);
        }
      }
      return { samples: opens };
    });

    // Arrow keys walk out along a branch and back, and between neighbours.
    await evaluate("document.querySelector('.map-node[aria-pressed=true]').focus()");
    await measured('select', async () => {
      const samples = [];
      let moved = 0;
      let last = await selected();
      for (let index = 0; index < 40; index += 1) {
        samples.push(await armedInput('keydown', () => key(['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowLeft'][index % 8])));
        const now = await selected();
        if (now !== last) moved += 1;
        last = now;
      }
      expect(moved >= 25, `selection moved only ${moved} times`);
      return { samples };
    });

    const pickNode = async (id) => {
      for (let attempt = 0; attempt < 3 && await selected() !== id; attempt += 1) {
        await evaluate(`document.querySelector('[data-node-id="${id}"]').click()`);
        await sleep(200);
      }
      expect(await selected() === id, `could not select ${id}`);
    };
    const type = async (name, selector, marker) => {
      await pickNode('n-9');
      await evaluate(`(() => { const field = document.querySelector(${JSON.stringify(selector)}); field.focus(); field.setSelectionRange(0, 0); })()`);
      await measured(name, async () => {
        const samples = [];
        for (const char of marker) samples.push(await armedInput('input', () => call('Input.insertText', { text: char })));
        await savedWhen(marker);
        return { samples };
      });
      expect((await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`)).startsWith(marker), `${name}: text lost`);
    };
    await type('typeTitle', '#edit-node-title', TITLE_TYPED);
    await type('typeBody', '#markdown-body', BODY_TYPED);

    // Tab adds a child below the selected card; each undo takes one back.
    await pickNode('n-20');
    await evaluate("document.querySelector('.map-node[aria-pressed=true]').focus()");
    await measured('addChild', async () => {
      const samples = [];
      for (let index = 0; index < 10; index += 1) {
        samples.push(await armedInput('keydown', () => key('Tab')));
        await evaluate(`__bench.until(() => document.querySelectorAll('.map-node').length === ${draft.nodes.length + index + 1})`);
        await evaluate("(document.activeElement?.blur?.(), document.querySelector('.map-node[aria-pressed=true]').focus())");
      }
      return { samples };
    });
    await measured('undo', async () => {
      const samples = [];
      for (let index = 0; index < 10; index += 1) samples.push(await armedInput('keydown', () => key('z', process.platform === 'darwin' ? 4 : 2)));
      return { samples };
    });
    expect(await count() === draft.nodes.length, 'undo did not restore the map');

    const empty = () => evaluate(`(() => { const r = document.querySelector('.canvas').getBoundingClientRect();
      for (let y = r.top + 90; y < r.bottom - 90; y += 12) for (let x = r.left + 60; x < r.right - 60; x += 12) if (document.elementFromPoint(x, y)?.closest('.map-node,button,.map-overview,[role=group],[role=toolbar]') === null && document.elementFromPoint(x, y).closest('.canvas')) return { x, y };
      throw new Error('no empty canvas'); })()`);
    const start = await empty();
    await measured('pan', async () => {
      await mouse('mousePressed', start.x, start.y);
      const result = await stream(120, (index) => mouse('mouseMoved', start.x + 120 * Math.sin(index / 10), start.y + 80 * Math.sin(index / 14)));
      await mouse('mouseReleased', start.x, start.y);
      return result;
    });
    await measured('zoom', () => stream(60, (index) => call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: start.x, y: start.y, deltaX: 0, deltaY: index < 30 ? 25 : -25, modifiers: 2 })));

    // Brings the card into view by selecting it, then finds a point of it that is not covered: cards may
    // be taller than the screen, and the free view stacks cards whose stored positions are close.
    const grab = async (id) => {
      await pickNode('n-3'); // Only a new selection moves the view.
      await pickNode(id);
      await sleep(400);
      return evaluate(`(() => { const card = document.querySelector('[data-node-id="${id}"]'); const r = card.getBoundingClientRect();
        for (let y = Math.max(r.top, 130) + 6; y < Math.min(r.bottom, innerHeight - 100); y += 6) for (let x = r.left + 6; x < r.right; x += 6)
          if (document.elementFromPoint(x, y)?.closest('.map-node') === card) return { x, y, id: '${id}', left: card.style.left };
        throw new Error('card cannot be grabbed'); })()`);
    };

    // Drag a branch in the tree view, hover over other cards, and drop it back where it changes nothing.
    await pickNode('n-9');
    await evaluate("document.querySelector('button.zoom-level').click()");
    await sleep(600);
    const card = await grab('n-9');
    await measured('treeDrag', async () => {
      await mouse('mousePressed', card.x, card.y);
      const result = await stream(90, (index) => mouse('mouseMoved', card.x + 160 * Math.sin(index / 9), card.y + 120 * Math.sin(index / 13)));
      expect(await evaluate("document.querySelector('.map-node.dragging') !== null"), 'tree drag did not start');
      await mouse('mouseMoved', card.x, card.y);
      await mouse('mouseReleased', card.x, card.y);
      return result;
    });

    await evaluate("[...document.querySelectorAll('.top-bar nav button')].at(-1).click()");
    await sleep(800);
    expect(await evaluate("document.querySelector('.canvas').dataset.structure") === 'free', 'free view did not open');
    // Stored positions may stack the cards, so take whichever card is on top somewhere on the canvas.
    const free = await evaluate(`(() => { for (let y = 200; y < innerHeight - 120; y += 10) for (let x = 120; x < 1000; x += 10) {
      const card = document.elementFromPoint(x, y)?.closest('.map-node:not(.root)');
      if (card) return { x, y, id: card.dataset.nodeId, left: card.style.left };
    } throw new Error('no card in view'); })()`);
    await measured('freeDrag', async () => {
      await mouse('mousePressed', free.x, free.y);
      const result = await stream(90, (index) => mouse('mouseMoved', free.x + index, free.y + index / 2));
      await mouse('mouseReleased', free.x + 89, free.y + 44);
      return result;
    });
    const freeLeft = await evaluate(`document.querySelector('[data-node-id="${free.id}"]').style.left`);
    expect(freeLeft !== free.left, 'free drag did not move the card');
    await savedWhen(`"left":"${freeLeft}"`);

    await call('HeapProfiler.collectGarbage');
    const final = await metrics();
    steps.memory = { heapMB: final.JSHeapUsedSize / 1e6, domNodes: final.Nodes };
    steps.storage = await evaluate("({ localStorageMChars: Object.entries(localStorage).reduce((sum, [k, v]) => sum + k.length + v.length, 0) / 1e6, failures: __bench.storage.failures, warning: document.querySelector('.data-recovery') !== null })");
    // Whether the record a restart would read holds the last edits of the steps above.
    const records = (await evaluate("Object.entries(localStorage).filter(([key]) => key.startsWith('ideamap.canvas-record.v2.')).map(([, value]) => value)"))
      .map((value) => JSON.parse(value)).filter((record) => record.entry.title === title);
    const stored = records.length === 1 && JSON.parse(records[0].raw).nodes;
    steps.storage.lastEditsOnDevice = Boolean(stored) && stored.some((node) => node.label.startsWith(TITLE_TYPED) && node.markdownContent.body.startsWith(BODY_TYPED)) &&
      stored.find((node) => node.id === free.id).position.left === freeLeft;
    await page.close();
    return steps;
  } catch (error) {
    if (process.env.BENCH_SHOT && openPage) {
      const { data } = await openPage.call('Page.captureScreenshot', { format: 'png' });
      await writeFile(process.env.BENCH_SHOT, Buffer.from(data, 'base64'));
    }
    throw error;
  } finally {
    const stopped = new Promise((done) => server.once('exit', done));
    // A graceful stop would wait for the page's event stream, which is still open after a failed step.
    server.kill('SIGKILL');
    await stopped;
    await rm(directory, { recursive: true, force: true });
  }
}

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
};

const web = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://x').pathname;
  try {
    const file = join(args.dist, path === '/' ? 'index.html' : path);
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => web.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${web.address().port}`;
const chrome = await launchChrome();
const runs = [];
try {
  for (let index = 0; index < Number(args.runs); index += 1) {
    runs.push(await oneRun(chrome, origin, args.profile));
    process.stderr.write(`run ${index + 1}/${args.runs} done\n`);
  }
} finally {
  await chrome.close();
  web.close();
}

const summary = {};
for (const name of Object.keys(runs[0])) {
  const rows = runs.map((run) => run[name]);
  const row = summary[name] = {};
  if (rows[0].samples) {
    const samples = rows.flatMap((item) => item.samples);
    Object.assign(row, { n: samples.length, p50: quantile(samples, 0.5), p95: quantile(samples, 0.95), max: Math.max(...samples) });
    if (rows[0].events) row.over20ms = samples.filter((value) => value > 20).length / samples.length;
  }
  for (const key of Object.keys(rows[0])) {
    if (key === 'samples' || key === 'events') continue;
    const values = rows.map((item) => Number(item[key]));
    row[key] = quantile(values, 0.5);
    if (key === 'cpuMs') row.cpuRange = [Math.min(...values), Math.max(...values)];
  }
}
const report = { when: new Date().toISOString(), dist: args.dist, profile: args.profile, runs: runs.length, cpuThrottle: Number(args.cpu), library: Number(args.library),
  machine: cpus()[0].model, loadavg: loadavg(), chrome: chrome.version, node: process.version, summary, raw: runs };
if (args.out) await writeFile(args.out, `${JSON.stringify(report)}\n`);
console.log(`${args.profile} · cpu x${args.cpu} · ${runs.length} runs · ${chrome.version} · load ${loadavg()[0].toFixed(1)}`);
console.table(Object.fromEntries(Object.entries(summary).map(([name, row]) => [name, Object.fromEntries(Object.entries(row).map(([key, value]) =>
  [key, Array.isArray(value) ? value.map((item) => item.toFixed(0)).join('–') : Math.round(value * 100) / 100]))])));
