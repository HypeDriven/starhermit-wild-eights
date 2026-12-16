// First-time phone player playtest: touch taps on real UI only.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = resolve('out/playtest/phone');
mkdirSync(OUT, { recursive: true });
function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.setDefaultTimeout(5000);
const cdp = await ctx.newCDPSession(page);
const T0 = Date.now(); const log = (...a) => console.log(((Date.now()-T0)/1000|0)+'s', ...a);
const late = () => Date.now() - T0 > 540000;
page.on('pageerror', (e) => log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') log('CONSOLE', m.text().slice(0, 200)); });
let n = 0, acts = 0;
const shot = async (tag = '') => { n++; await page.screenshot({ path: join(OUT, String(n).padStart(2, '0') + '.png') }).catch(() => {}); log('shot', n, tag); };
const tap = async (loc) => {
  if (late()) throw new Error('deadline');
  const b = await loc.boundingBox({ timeout: 3000 }).catch(() => null); if (!b) return false;
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await page.waitForTimeout(80);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  if (++acts % 4 === 0) await shot('act' + acts);
  return true;
};
const btn = (name) => page.getByRole('button', { name, exact: true }).first();
const has = async (name) => (await page.getByRole('button', { name, exact: typeof name === 'string' }).count()) > 0;
const tapName = async (name) => { const l = btn(name); if (await l.count()) return tap(l); return false; };
const over = async () => (await page.getByText(/^Round over/).count()) > 0;
const rnd = (a) => a[Math.floor(Math.random() * a.length)];

/** Play until round over. mode 'smart' = first playable; 'dumb' = random playable, no Draw unless forced */
async function playRound(mode, maxTurns = 250) {
  for (let t = 0; t < maxTurns && !late(); t++) {
    if (t % 5 === 0) log('turn', t, mode);
    if (await over()) return true;
    const suit = page.getByRole('button', { name: /^(hearts|diamonds|clubs|spades) \(\d+\)$/ });
    if (await suit.count()) { await tap(mode === 'smart' ? suit.first() : suit.nth(await suit.count() - 1)); continue; }
    const cards = page.getByRole('button', { name: /, playable$/ });
    const c = await cards.count();
    if (c) { await tap(mode === 'smart' ? cards.first() : cards.nth(Math.floor(Math.random() * c))); }
    else if (await btn('Draw').isEnabled().catch(() => false)) await tap(btn('Draw'));
    await page.waitForTimeout(600);
  }
  return false;
}
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 90000 }).catch(() => log('no Play button'));
  await page.waitForTimeout(25000);
  await shot('title');
  log('aria:', (await page.locator('body').ariaSnapshot().catch(() => '')).replace(/\n/g, ' ').slice(0, 500));
  await tapName('How to Play'); await shot('howto');
  await tapName('Back'); await page.waitForTimeout(500);
  await tapName('Play'); await shot('modes');
  // Learn
  await tapName(/^Learn/ ) || await tap(page.getByRole('button', { name: /Learn/ }).first());
  await page.waitForTimeout(2500); await shot('learn start');
  log('learn text:', (await page.locator('body').innerText().catch(() => '')).slice(0, 300).replace(/\n/g, ' '));
  for (let i = 0; i < 4; i++) { if (await playRound('smart', 40)) break; }
  await shot('learn end');
  log('learn after:', (await page.getByRole('button').allInnerTexts().catch(() => [])).join(' | '));
  // Back to menu, then Practice
  for (const r of [/^Menu/, /^Leave round/, /^Back/]) { if (await page.getByRole('button', { name: r }).count()) { await tap(page.getByRole('button', { name: r }).first()); break; } }
  await page.waitForTimeout(1000); await shot('after learn');
  const results = [];
  for (const [diff, mode] of [['Relaxed', 'smart'], ['Expert', 'dumb'], ['Regular', 'smart']]) {
    if (!(await page.getByRole('button', { name: /^Practice/ }).count())) { await tapName('Play'); await page.waitForTimeout(600); }
    await tap(page.getByRole('button', { name: /^Practice/ }).first()); await page.waitForTimeout(800); await shot('practice setup ' + diff);
    await tapName(diff); await tapName('3 rivals'); await tapName('Start'); await page.waitForTimeout(2500); await shot('practice ' + diff + ' start');
    const ok = await playRound(mode, 300);
    await page.waitForTimeout(1200); await shot('result ' + diff);
    const txt = (await page.locator('body').innerText().catch(() => '')).replace(/\n/g, ' ').slice(0, 300);
    results.push([diff, mode, ok, txt]); log('RESULT', diff, mode, ok, txt);
    for (const r of [/^Menu/, /^Back/]) { if (await page.getByRole('button', { name: r }).count()) { await tap(page.getByRole('button', { name: r }).first()); break; } }
    await page.waitForTimeout(1000);
  }
} catch (e) { log('ERROR', e.stack); await shot('error'); }
await close(); server.close();
process.exit(0);
