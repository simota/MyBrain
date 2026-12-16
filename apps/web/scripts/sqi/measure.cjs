// SQI measurement harness (fixed before any code change). Usage: node measure.cjs <label>
// Drives the production build (vite preview :4173) with no backend, through fixed scenarios.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const AXE = fs.readFileSync(process.env.AXE_CORE_PATH || require.resolve('axe-core/axe.min.js'), 'utf8');
const label = process.argv[2] || 'run';
const OUT = path.join(process.env.SQI_OUT_DIR || path.join(__dirname, 'out'), label);
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.SQI_BASE_URL || 'http://localhost:4173/';
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 834, height: 1112 }, mobile: { width: 390, height: 844 } };
const THEMES = ['default', 'dark'];
const THEME_NAME = 'BtoB SaaS の業務効率化を検証する';

async function axe(page) {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, targets: v.nodes.slice(0, 4).map((n) => n.target.join(' ')) }));
  });
}

async function layoutMetrics(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const hOverflow = doc.scrollWidth > doc.clientWidth + 1;
    const vw = window.innerWidth;
    const interactive = [...document.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && el.type !== 'file'; });
    const small = interactive.filter((el) => { const r = el.getBoundingClientRect(); return r.width < 24 || r.height < 24; })
      .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}[${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}]`);
    const offscreen = interactive.filter((el) => { const r = el.getBoundingClientRect(); return r.right > vw + 1 || r.left < -1; })
      .filter((el) => !el.closest('.canvas'))
      .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`);
    // Text clipping: text-bearing elements whose content overflows with overflow:hidden and no ellipsis.
    const clipped = [...document.querySelectorAll('body *')].filter((el) => {
      if (el.closest('.canvas') || !el.childNodes.length) return false;
      // Screen-reader-only text (1x1px clipped) is intentionally invisible, not clipped content.
      const box = el.getBoundingClientRect();
      if (box.width <= 1 && box.height <= 1) return false;
      const s = getComputedStyle(el);
      if (!(s.overflowX === 'hidden' || s.overflow === 'hidden') || s.textOverflow === 'ellipsis') return false;
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      return hasText && el.scrollWidth > el.clientWidth + 1;
    }).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`);
    const h1 = document.querySelectorAll('h1').length;
    const landmarksMain = document.querySelectorAll('main').length;
    return { hOverflow, interactiveCount: interactive.length, smallTargets: small, offscreen, clipped, h1, landmarksMain };
  });
}

// Tab through the page; for each stop, compare focus styling vs. the same element blurred.
async function focusAudit(page, maxStops = 60) {
  await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
  await page.mouse.click(1, 1).catch(() => {});
  const seen = new Set();
  const missing = [];
  let stops = 0;
  for (let i = 0; i < maxStops; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const key = el.tagName + '|' + el.className + '|' + (el.getAttribute('aria-label') || el.textContent || '').slice(0, 30);
      const pick = (s) => [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join(';');
      const focused = pick(getComputedStyle(el));
      return { key, focused, desc: `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}` + ' ' + (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 20) };
    });
    if (!info) break;
    if (seen.has(info.key)) break;
    seen.add(info.key);
    stops++;
    // Measure unfocused style by removing focus temporarily via a clone-free approach: blur then read, then refocus.
    const unfocused = await page.evaluate(() => {
      const el = document.activeElement; window.__last = el; el.blur();
      const s = getComputedStyle(el);
      const v = [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join(';');
      el.focus({ focusVisible: true });
      return v;
    });
    const hasOutline = !/^none;/.test(info.focused) && !/;0px;/.test(info.focused.split(';').slice(0, 2).join(';') + ';');
    if (info.focused === unfocused && !hasOutline) missing.push(info.desc);
  }
  return { stops, missing };
}

async function snap(page, name, record) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
  const a = await axe(page);
  const l = await layoutMetrics(page);
  record[name] = { axe: a, layout: l };
}

async function startCanvas(page) {
  await page.getByRole('button', { name: /新しいマップを作る/ }).click();
  await page.locator('#theme-input').fill(THEME_NAME);
  await page.locator('#theme-input').press('Enter');
  await page.locator('.map-node').first().waitFor();
}

(async () => {
  const browser = await chromium.launch();
  const record = {};
  const perf = {};
  for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
    for (const theme of THEMES) {
      if (vpName !== 'desktop' && theme === 'dark') continue;
      const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, locale: 'ja-JP' });
      await ctx.addInitScript((t) => { try { if (!sessionStorage.getItem('__init')) { localStorage.clear(); localStorage.setItem('ideamap-theme', t); sessionStorage.setItem('__init', '1'); } } catch {} }, theme);
      await ctx.route('http://localhost:8787/**', (route) => route.abort());
      const page = await ctx.newPage();
      const p = `${vpName}-${theme}`;
      const t0 = Date.now();
      await page.goto(BASE, { waitUntil: 'load' });
      await page.getByRole('button', { name: /新しいマップを作る/ }).waitFor();
      if (vpName === 'desktop' && theme === 'default') perf.homeReadyMs = Date.now() - t0;
      await snap(page, `${p}-01-home-empty`, record);
      await page.getByRole('button', { name: /新しいマップを作る/ }).click();
      await page.locator('#theme-input').waitFor();
      await snap(page, `${p}-02-theme-start`, record);
      await page.locator('#theme-input').fill(THEME_NAME);
      await page.locator('#theme-input').press('Enter');
      await page.locator('.map-node').first().waitFor();
      // Add three children with Enter on the canvas (keyboard flow).
      await page.locator('.map-node').first().focus();
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('Escape');
        await page.locator('.map-node').first().focus();
        const before = await page.locator('.map-node').count();
        const ts = Date.now();
        await page.keyboard.press('Enter');
        await page.waitForFunction((n) => document.querySelectorAll('.map-node').length > n, before);
        if (vpName === 'desktop' && theme === 'default') (perf.addNodeMs ||= []).push(Date.now() - ts);
        await page.keyboard.press('Escape');
      }
      await page.mouse.click(5, vp.height - 5).catch(() => {});
      await snap(page, `${p}-03-workspace`, record);
      if (vpName === 'desktop') record[`${p}-03-workspace`].focus = await focusAudit(page);
      // Search drawer
      await page.getByRole('button', { name: 'アウトラインと検索' }).click().catch(() => {});
      await snap(page, `${p}-04-search-drawer`, record);
      await page.getByRole('button', { name: 'ドロワーを閉じる' }).click().catch(() => {});
      // Settings drawer
      await page.getByRole('button', { name: '設定', exact: true }).click().catch(() => {});
      await snap(page, `${p}-05-settings-drawer`, record);
      await page.getByRole('button', { name: 'ドロワーを閉じる' }).click().catch(() => {});
      // Export drawer
      await page.getByRole('button', { name: '出力', exact: true }).click().catch(() => {});
      await snap(page, `${p}-06-export`, record);
      await page.getByRole('button', { name: '出力を閉じる' }).click().catch(() => {});
      // Home with one canvas
      await page.getByRole('button', { name: /マップ一覧/ }).first().click();
      await page.locator('.canvas-card').first().waitFor();
      await snap(page, `${p}-07-home-list`, record);
      if (vpName === 'desktop') record[`${p}-07-home-list`].focus = await focusAudit(page);
      // Delete confirm state
      await page.getByRole('button', { name: '削除', exact: true }).first().click();
      const afterDeleteFocus = await page.evaluate(() => document.activeElement === document.body ? 'body' : document.activeElement.textContent.trim());
      record[`${p}-07-home-list`].focusAfterDeleteClick = afterDeleteFocus;
      await snap(page, `${p}-08-home-confirm-delete`, record);
      await ctx.close();
    }
  }
  // CLS during workspace boot
  {
    const ctx = await browser.newContext({ viewport: VIEWPORTS.desktop });
    await ctx.route('http://localhost:8787/**', (route) => route.abort());
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
    await page.goto(BASE);
    await startCanvas(page);
    await page.waitForTimeout(800);
    perf.clsHomeToWorkspace = await page.evaluate(() => window.__cls);
    await ctx.close();
  }
  await browser.close();
  // Summaries
  const summary = { label, perf, screens: {} };
  let axeTotal = 0, axeSerious = 0;
  const rules = {};
  for (const [k, v] of Object.entries(record)) {
    const nodes = v.axe.reduce((s, x) => s + x.nodes, 0);
    const serious = v.axe.filter((x) => x.impact === 'serious' || x.impact === 'critical').reduce((s, x) => s + x.nodes, 0);
    axeTotal += nodes; axeSerious += serious;
    for (const x of v.axe) rules[x.id] = (rules[x.id] || 0) + x.nodes;
    summary.screens[k] = { axeNodes: nodes, axeSerious: serious, hOverflow: v.layout.hOverflow, smallTargets: v.layout.smallTargets.length, offscreen: v.layout.offscreen.length, clipped: v.layout.clipped.length, h1: v.layout.h1, focusMissing: v.focus?.missing.length, focusStops: v.focus?.stops, focusAfterDeleteClick: v.focusAfterDeleteClick };
  }
  summary.totals = { axeNodes: axeTotal, axeSeriousNodes: axeSerious, rules,
    hOverflowScreens: Object.values(summary.screens).filter((s) => s.hOverflow).length,
    smallTargets: Object.values(summary.screens).reduce((s, x) => s + x.smallTargets, 0),
    offscreenControls: Object.values(summary.screens).reduce((s, x) => s + x.offscreen, 0),
    clippedText: Object.values(summary.screens).reduce((s, x) => s + x.clipped, 0),
    focusMissing: Object.values(summary.screens).reduce((s, x) => s + (x.focusMissing || 0), 0),
    screens: Object.keys(summary.screens).length };
  fs.writeFileSync(path.join(OUT, 'record.json'), JSON.stringify(record, null, 2));
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary.totals, null, 2), JSON.stringify(perf));
})().catch((e) => { console.error(e); process.exit(1); });
