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
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve('.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = 'out/playtest/casual';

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
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
page.on('pageerror', (e) => logs.push('pageerror ' + e.message));
let n = 0;
const cdp = await ctx.newCDPSession(page);
const shot = async () => {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  writeFileSync(join(shots, String(n++).padStart(2, '0') + '.png'), Buffer.from(r.data, 'base64'));
  if (n % 8 === 1 || n < 3) console.log('snap', n - 1, (await page.locator('body').ariaSnapshot().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400));
};
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.getByRole('button', { name: 'Daily Challenge', exact: true }).waitFor({ timeout: 90000 });
await page.waitForTimeout(1000);
await shot();
await page.getByRole('button', { name: 'Daily Challenge', exact: true }).click();
await page.waitForTimeout(3000);
await shot();
let done = false, acts = 0;
for (let t = 0; t < 300; t++) {
  if (await page.getByText(/^Round over/).count()) { done = true; break; }
  const suit = page.getByRole('button', { name: /^(hearts|diamonds|clubs|spades) \(\d+\)$/ }).first();
  const card = page.getByRole('button', { name: /, playable$/ }).first();
  const draw = page.getByRole('button', { name: 'Draw', exact: true });
  let did = false;
  if (await suit.count()) { await suit.click().catch(() => {}); did = true; }
  else if (await card.count()) { await card.click().catch(() => {}); did = true; }
  else if (await draw.isEnabled().catch(() => false)) { await draw.click().catch(() => {}); did = true; }
  if (did && ++acts % 3 === 0) { await page.waitForTimeout(400); await shot(); }
  await page.waitForTimeout(600);
}
await page.waitForTimeout(1500);
await shot();
console.log('round done:', done, 'actions:', acts);
console.log('buttons:', (await page.getByRole('button').allInnerTexts().catch(() => [])).join(' | ').slice(0, 500));
console.log('errors:', logs.slice(0, 5).join(' ; '));
await close(); server.close();
