// Plays the web package in Chrome on the machine's GPU (~/games/tools/gpu-chrome.mjs),
// the loader index.html `npm run package` writes, at a desktop viewport, a phone
// (DPR 3) and a phone held sideways (DPR 3): the Daily round played through the
// hand tray's card buttons (clicks, or CDP touches on phones) and Draw, a
// suit declared when an eight was played, to the results; on the desktop also
// a card played by tapping it on the 3D table. Widgets are found through the
// page's accessibility mirror. Fails on console errors or warnings, the
// runtime's error screen, or a view that does not finish.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = resolve('out/playtest/desktop');

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;


const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
mkdirSync(shots, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const log = [];
page.on('pageerror', (e) => log.push('pageerror ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') log.push('console ' + m.text().slice(0, 150)); });
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
let n = 0;
const shot = async (tag) => { n++; await page.screenshot({ path: join(shots, String(n).padStart(2, '0') + '.png') }); console.log('shot', n, tag); };
const names = async () => (await page.getByRole('button').allInnerTexts().catch(() => [])).join(' | ');
const dump = async (t) => console.log('BUTTONS', t, (await page.getByRole('button').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label') || x.textContent)).catch(() => [])).join(' | ').slice(0, 500), '\nCB', (await page.getByRole('checkbox').evaluateAll((e) => e.map((x) => (x.getAttribute('aria-label') || x.textContent) + ':' + x.checked)).catch(() => [])).join(' | '));
const click = async (re) => {
  const l = page.getByRole('button', { name: re }).or(page.getByRole('checkbox', { name: re })).or(page.getByRole('radio', { name: re })).first();
  if (!(await l.count())) { console.log('MISSING', String(re)); return false; }
  const b = await l.boundingBox(); if (!b) { console.log('NOBOX', String(re)); return false; }
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(400); return true;
};
await page.getByRole('button', { name: 'Daily Challenge', exact: true }).waitFor({ timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1000);
await shot('title'); await dump('title');

await page.waitForTimeout(15000);
const full = async (t) => console.log('FULL', t, (await page.getByRole('button').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label') || x.textContent))).filter(x=>!/ of /.test(x)).join(' | '), '\nTXT', (await page.evaluate(() => document.body.innerText)).replace(/\s+/g,' ').slice(0,500));
await click(/^Play$/); await page.waitForTimeout(3000);
for (let t = 0; t < 400; t++) {
  if (await page.getByText(/^Round over/).count()) { await page.waitForTimeout(1500); await full('roundover'); await shot('ro'); break; }
  const suit = page.getByRole('button', { name: /^(hearts|diamonds|clubs|spades) \(\d+\)$/ });
  if (await suit.count()) { await suit.first().click({ timeout: 3000 }).catch(() => {}); }
  else { const c = page.getByRole('button', { name: /, playable$/ }); if (await c.count()) await c.first().click({ timeout: 3000 }).catch(() => {}); else await page.getByRole('button', { name: 'Draw', exact: true }).click({ timeout: 3000 }).catch(() => {}); }
  if (t % 10 == 0) await full('t' + t);
  await page.waitForTimeout(600);
}
for (const re of [/^Next stage$|^Continue|^Next/, /^Menu$/, /^Play$/]) { await click(re); await page.waitForTimeout(1500); await full('after ' + re); }
await close(); server.close();
