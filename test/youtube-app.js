// Runs the real app: the YouTube button next to Start, in all three places, and what it does to the blocking.
const { _electron } = require('/home/claude/hub/node_modules/playwright-core');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const APP = path.join(__dirname, '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-')), DATA = base + '/data', FRONT = base + '/front', f = DATA + '/settings.json', OUT = '/home/claude/shots'; fs.mkdirSync(DATA);
(async () => {
  const env = { ...process.env, HUB_DATA: DATA, HUB_SERVER: 'ws://localhost:4123/', HUB_UPDATES: 'http://localhost:4500/x/', HUB_WINDOWS: APP + '/test/fake-windows.js', HUB_WINDOWS_FILE: FRONT };
  const app = await _electron.launch({ executablePath: '/home/claude/hub/node_modules/electron/dist/electron', args: ['--no-sandbox', '--password-store=basic', APP], env }); const w = await app.firstWindow();
  const watch = (p) => p.on('pageerror', (e) => { console.log('PAGE ERROR', e); process.exitCode = 1; }); watch(w); app.on('window', watch); await w.emulateMedia({ colorScheme: 'dark' });
  const saved = () => JSON.parse(fs.readFileSync(f)).today, until = async (fn) => { for (let i = 0; !(await fn()); i++) { assert(i < 120, 'too long: ' + fn); await new Promise((r) => setTimeout(r, 100)); } };
  const page = async (n) => { let p; await until(() => (p = app.windows().find((x) => x.url().includes(n)))); return p; };
  const cover = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((x) => x.webContents.getURL().includes('cover') && x.isVisible()));
  const front = (title) => fs.writeFileSync(FRONT, JSON.stringify([{ app: 'opera', id: 1, title: title + ' - Opera', x: 0, y: 0, width: 1200, height: 800, front: true, ghost: false }]));
  const shot = (p, n) => p.screenshot({ path: `${OUT}/yt-${n}.png` }), on = (l) => l.getAttribute('aria-pressed');
  // popup
  const hi = await page('popup'); await hi.waitForSelector('#ask:visible'); const r = (p, n) => p.locator('.slot:visible').nth(n);
  assert(await r(hi, 0).locator('.yt').isDisabled()); await r(hi, 0).locator('.what').fill('Weld the fixture'); await r(hi, 0).locator('.yt').click(); await until(() => saved().slots[0].youtube && saved().slots[0].text === 'Weld the fixture');
  await r(hi, 1).locator('.what').fill('Email Sam'); await until(() => saved().slots[1].text); await hi.waitForTimeout(400); await shot(hi, 'popup'); await hi.click('#ask-save').catch(() => {});
  // home
  const hy = w.locator('#c-buttons .yt'); await until(async () => (await on(hy)) === 'true'); await w.mouse.move(5, 5); await w.waitForTimeout(400); await shot(w, 'home-on'); await hy.click(); await until(() => !saved().slots[0].youtube); await w.waitForTimeout(300); await shot(w, 'home-off'); await hy.click(); await until(() => saved().slots[0].youtube);
  const size = (x, y) => app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('index')).setSize(x, y), [x, y]); await size(700, 600); await w.waitForTimeout(500); await shot(w, 'home-small'); await w.click('#to-today'); await w.waitForTimeout(300); await shot(w, 'today-small'); await size(1280, 900); await w.locator('.home:visible').click();
  await w.click('#to-today'); await w.waitForTimeout(300); await shot(w, 'today-dark'); await w.emulateMedia({ colorScheme: 'light' }); await w.waitForTimeout(200); await shot(w, 'today-light');
  // timer with YouTube: add-on is told, cover stays away, Instagram still blocked
  const { WebSocket } = require('ws'), { ID } = require(APP + '/lib/addon'); let last; const ws = new WebSocket('ws://127.0.0.1:47615', { origin: `chrome-extension://${ID}`, headers: { 'User-Agent': 'Chrome/150' } }); ws.on('message', (d) => { const m = JSON.parse(d); if (m.sites) last = m; });
  const names = () => last.sites.map((x) => x.name);
  await r(w, 0).locator('.go').click(); await until(() => last && last.on); assert(!names().includes('YouTube') && names().includes('Instagram')); await until(() => r(w, 0).locator('.yt').isDisabled()); assert.equal(await on(r(w, 0).locator('.yt')), 'true'); await w.waitForTimeout(300); await shot(w, 'running');
  front('Fixture tips - YouTube'); await w.waitForTimeout(2500); assert(!(await cover()), 'YouTube open'); front('Reels • Instagram'); await until(cover); front('Fixture tips - YouTube'); await until(async () => !(await cover()));
  await w.locator('.home:visible').click(); await w.waitForSelector('#center.on'); assert(!(await hy.isVisible())); await w.click('#to-today'); await w.click('#now-done'); await until(() => !saved().timer && !last.on);
  // the next one doesn't have it
  await r(w, 1).locator('.go').click(); await until(() => last.on); assert(names().includes('YouTube')); await until(cover); console.log('ALL GOOD');
  await app.evaluate(({ app }) => app.quit()).catch(() => {}); process.exit();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
