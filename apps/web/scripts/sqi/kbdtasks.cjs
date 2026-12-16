// Keyboard-only completion of the six U1 tasks (AI-scripted, not a user test). Start: focus on <body>.
const { chromium } = require('playwright');
const BASE = process.env.SQI_BASE_URL || process.env.U || 'http://localhost:4173/';
async function tabTo(p, re, max = 80, shift = false) {
  for (let i = 0; i < max; i++) {
    await p.keyboard.press(shift ? 'Shift+Tab' : 'Tab'); await p.waitForTimeout(30);
    const name = await p.evaluate(() => { const e = document.activeElement; return e === document.body ? '' : (e.getAttribute('aria-label') || e.textContent || '').trim(); });
    if (re.test(name)) { if (process.env.DEBUG) console.error('matched', re, JSON.stringify(name.slice(0, 40))); return true; }
  }
  return false;
}
const blurAll = (p) => p.evaluate(() => { document.activeElement?.blur(); });
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route('http://localhost:8787/**', (r) => r.abort());
  const p = await ctx.newPage(); await p.goto(BASE);
  const res = {};
  // T1 create canvas + start theme
  res.T1 = await tabTo(p, /新しいマップを作る/);
  if (res.T1) {
    await p.keyboard.press('Enter');
    res.T1 = await p.locator('#theme-input').waitFor({ timeout: 3000 }).then(() => true, () => false);
    // Reach the textarea by keyboard if it is not focused already.
    for (let i = 0; res.T1 && i < 20 && !(await p.evaluate(() => document.activeElement?.id === 'theme-input')); i++) await p.keyboard.press('Tab');
    await p.keyboard.type('キーボード検証'); await p.keyboard.press('Enter');
    res.T1 = await p.locator('.map-node').first().waitFor({ timeout: 3000 }).then(() => true, () => false);
  }
  // T2 add a child with Enter
  await blurAll(p); const n0 = await p.locator('.map-node').count(); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  res.T2 = (await p.locator('.map-node').count()) > n0;
  await p.keyboard.press('Escape'); await blurAll(p);
  // T3 open search from the rail, find the root and select it
  res.T3 = await tabTo(p, /^アウトラインと検索$/);
  if (res.T3) { await p.keyboard.press('Enter'); await p.waitForTimeout(100); await p.keyboard.type('キーボード'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    res.T3 = (await p.locator('.map-node[data-node-id="root"]').getAttribute('aria-pressed')) === 'true'; }
  // T4 open export and save JSON
  await blurAll(p);
  res.T4 = (await tabTo(p, /^出力$/)) || (await blurAll(p), await tabTo(p, /^出力$/, 80, true));
  if (res.T4) { await p.keyboard.press('Enter'); await p.waitForTimeout(100); const dl = p.waitForEvent('download', { timeout: 3000 }).catch(() => null);
    res.T4 = await tabTo(p, /^JSON を保存$/, 20); if (res.T4) { await p.keyboard.press('Enter'); res.T4 = Boolean(await dl); } }
  // T5 rename on the list — start condition: the list freshly opened (a reload always lands there).
  await p.goto(BASE); await p.locator('.canvas-card').first().waitFor({ timeout: 5000 });
  res.T5 = await tabTo(p, /^名前変更$/);
  if (res.T5) { await p.keyboard.press('Enter'); await p.keyboard.press('Control+A'); await p.keyboard.type('改名済み'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    res.T5 = (await p.locator('.canvas-card-name').first().textContent()) === '改名済み'; }
  // T6 delete on the list — same start condition.
  await p.goto(BASE); await p.locator('.canvas-card').first().waitFor({ timeout: 5000 });
  res.T6 = await tabTo(p, /^削除$/);
  if (res.T6) { await p.keyboard.press('Enter');
    res.T6 = (await p.evaluate(() => document.activeElement.textContent.trim())) === '削除する' || await tabTo(p, /^削除する$/, 5);
    if (res.T6) { await p.keyboard.press('Enter'); await p.waitForTimeout(150); res.T6 = (await p.locator('.canvas-card').count()) === 0; } }
  console.log(JSON.stringify(res), Object.values(res).filter(Boolean).length + '/6');
  await b.close();
})();
