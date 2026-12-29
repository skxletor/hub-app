// Runs the real desktop app from first open to update and rollback.
const { _electron } = require('/home/claude/hub/node_modules/playwright-core');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert'), { spawn, execFileSync } = require('child_process');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'app-')), DATA = base + '/data', ROOT = base + '/HubTest', UP = base + '/updates', OUT = '/home/claude/shots'; fs.mkdirSync(ROOT);
const env = { ...process.env, HUB_DATA: DATA, HUB_SERVER: 'ws://localhost:4123/hub/device', HUB_UPDATES: 'http://localhost:4300/', HUB_B2_LOOKUP: 'http://localhost:4400/' };
const open = async () => { const a = await _electron.launch({ executablePath: '/home/claude/hub/node_modules/electron/dist/electron', args: ['--no-sandbox', '--password-store=basic', '/home/claude/hub-app'], env }); const w = await a.firstWindow(); w.on('pageerror', (e) => console.log('PAGE ERROR', e)); w.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text())); return [a, w]; };
const server = (key, more = {}) => { const p = spawn('node', ['server.js'], { cwd: '/home/claude/login-node', env: { ...process.env, PORT: 4123, LOGIN_USERNAME: 'u', LOGIN_PASSWORD: 'p', JWT_SECRET: 's', HUB_KEY: key, ...more } }); return new Promise((r) => p.stdout.once('data', () => r(p))); };
const release = (v, change) => { fs.rmSync(UP, { recursive: true, force: true }); fs.cpSync('/home/claude/hub-app', UP, { recursive: true, filter: (f) => !/node_modules\/(?!ws)|\/test/.test(f) }); const p = JSON.parse(fs.readFileSync(UP + '/package.json')); p.version = v; fs.writeFileSync(UP + '/package.json', JSON.stringify(p)); change(); execFileSync('node', ['tools/release.js', 'Testing updates.'], { cwd: UP }); };
(async () => {
    const files = http.createServer((q, r) => fs.readFile(UP + decodeURIComponent(q.url), (e, d) => { r.writeHead(e ? 404 : 200); r.end(d); })).listen(4300);
    let srv = await server('');
    let [app, w] = await open(); const tab = async (id) => { if (!(await w.isVisible('#page-home'))) await w.locator('.home:visible').click(); await w.click('#to-' + id); }; await tab('files'); const shot = (n) => w.screenshot({ path: `${OUT}/app-${n}.png` });
    await w.waitForSelector('text=Pick a folder to share'); await shot(1);
    const pick = (p) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, p);
    for (const [p, say] of [['/', 'whole drive'], [os.homedir(), 'whole user folder'], [DATA, 'private data']]) { fs.mkdirSync(p, { recursive: true }); await pick(p); await w.click('#pick'); await w.waitForSelector(`#pick-error:has-text("${say}")`); }
    await pick(ROOT); await w.click('#pick'); await w.waitForSelector('#step-folder.done');
    await w.fill('#pw', 'short'); await w.fill('#pw2', 'shorx'); await w.click('#pw-save'); await w.waitForSelector("text=don't match"); await w.fill('#pw2', 'short'); await w.click('#pw-save'); await w.waitForSelector('text=at least 14');
    await w.click('#pw-make'); const pw = await w.inputValue('#pw'); assert.equal(pw.split(' ').length, 5); await shot(2); await w.fill('#pw2', pw); await w.click('#pw-save'); await w.waitForSelector("text=Render doesn't know this PC yet"); await shot(3);
    await w.click('#copy-key'); await w.waitForSelector('text=Copied'); const key = await app.evaluate(({ clipboard }) => clipboard.readText()); assert(key.length >= 40);
    const saved = fs.readFileSync(DATA + '/settings.json', 'utf8'); assert(!saved.includes(key) && !saved.includes(pw), 'secrets must not be readable');
    srv.kill(); srv = await server(key); await w.waitForSelector('#status-title:has-text("Connected")', { timeout: 40000 }); await w.waitForTimeout(400); await shot(4);
    await tab('settings'); await shot(5); await w.fill('#cap', '6'); await w.click('text=Save limit'); await w.waitForSelector('text=Saved'); await tab('files');
    await w.click('#pause'); await w.waitForSelector('#status-title:has-text("paused")'); await w.click('#pause'); await w.waitForSelector('#status-title:has-text("Connected")');
    console.log('setup, settings, pause: ok');
    // Backblaze setup
    const s3 = spawn('python3', ['-m', 'moto.server', '-p', '5055'], { stdio: 'ignore' }); for (;;) { if (await fetch('http://localhost:5055/').then(() => 1, () => 0)) break; await new Promise((r) => setTimeout(r, 200)); }
    const { B2 } = require('../lib/b2'); const b2 = new B2({ keyId: 'k', appKey: 's', bucket: 'bkt', endpoint: 'localhost:5055', scheme: 'http' }); await b2.request('PUT', '');
    const look = http.createServer((q, r) => { const id = Buffer.from(q.headers.authorization.slice(6), 'base64').toString(); if (!/:good$/.test(id)) { r.writeHead(401); return r.end('{}'); } r.end(JSON.stringify({ apiInfo: { storageApi: { s3ApiUrl: 'http://localhost:5055', bucketName: id.startsWith('all') ? null : 'bkt', namePrefix: null, capabilities: id.startsWith('ro') ? ['readFiles', 'listFiles'] : ['readFiles', 'writeFiles', 'deleteFiles', 'listFiles'] } } })); }).listen(4400);
    await w.click('#away-start'); await shot(7);
    for (const [id, key, say] of [['', '', 'Fill in both'], ['x', 'bad', "doesn't recognize"], ['all', 'good', 'every bucket'], ['ro', 'good', 'only read or only write']]) { await w.fill('#b2-id', id); await w.fill('#b2-key', key); await w.click('#b2-save'); await w.waitForSelector(`#b2-error:has-text("${say}")`); }
    fs.mkdirSync(ROOT + '/Classes'); fs.writeFileSync(ROOT + '/Classes/a.txt', 'hi'); await w.fill('#b2-id', 'k'); await w.fill('#b2-key', 'good'); await w.click('#b2-save'); await w.waitForSelector('text=Render needs the same Backblaze key'); await shot(8); assert(!fs.readFileSync(DATA + '/settings.json', 'utf8').includes('"good'));
    await pick(os.tmpdir()); await w.click('#star-folder'); await w.waitForSelector('text=inside your shared folder'); await pick(ROOT + '/Classes'); await w.click('#star-folder'); await w.waitForSelector('text=copied and ready'); assert((await b2.list('v1/f/')).length === 1);
    fs.writeFileSync(ROOT + '/loose.txt', 'x'); await w.check('#everything'); await w.waitForSelector('#star-buttons', { state: 'hidden' }); for (let i = 0; (await b2.list('v1/f/')).length !== 2; i++) { assert(i < 100); await w.waitForTimeout(100); } await shot('all'); await tab('settings'); await w.fill('#copy-cap', '50'); await w.click('#copy-form >> text=Save limit'); await w.waitForSelector('text=Saved'); await shot('limits'); await tab('files'); await w.waitForSelector('text=of 50 GB'); await w.uncheck('#everything'); await w.click('#star-folder'); await w.waitForSelector('text=copied and ready');
    srv.kill(); srv = await server(key, { B2_KEY_ID: 'k', B2_APP_KEY: 'good' }); await w.click('text=Check again'); await w.waitForFunction(() => !document.querySelector('#todo li')); await w.waitForTimeout(300); await shot(9); console.log('backblaze setup, stars, missing-step hints: ok');
    // good update
    release('1.3.0', () => { const f = UP + '/ui/index.html'; fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('Recent activity', 'What happened lately')); });
    await tab('settings'); await w.click('#check-update'); await w.waitForSelector('text=Version 1.3.0 is ready'); await shot(6);
    // a tampered file must be refused
    const js = fs.readFileSync(UP + '/main.js'); fs.appendFileSync(UP + '/main.js', '//x'); await w.click('#update-go'); await w.waitForSelector("text=didn't download"); fs.writeFileSync(UP + '/main.js', js);
    await app.evaluate(({ app }) => { app.relaunch = () => {}; }); await Promise.all([app.waitForEvent('close'), w.click('#update-go')]);
    [app, w] = await open(); await w.waitForSelector('text=Version 1.3.0'); await w.waitForSelector('text=What happened lately'); await w.waitForSelector('text=copied and ready'); await w.waitForSelector('#status-title:has-text("Connected")'); console.log('update: ok, still set up'); await app.close();
    // broken update rolls back
    release('1.4.0', () => fs.writeFileSync(UP + '/main.js', 'throw new Error("broken on purpose")')); fs.cpSync(UP, DATA + '/versions/1.4.0', { recursive: true }); fs.writeFileSync(DATA + '/versions/1.4.0/.complete', '');
    for (let i = 0; i < 2; i++) { const p = spawn('/home/claude/hub/node_modules/electron/dist/electron', ['--no-sandbox', '--password-store=basic', '/home/claude/hub-app'], { env }); await new Promise((r) => { setTimeout(() => p.kill('SIGKILL'), 3000); p.on('exit', r); }); }
    [app, w] = await open(); await w.waitForSelector('text=Version 1.3.0'); console.log('broken update rolled back: ok'); await app.close();
    await app.evaluate(() => 1).catch(() => {}); s3.kill(); look.close(); srv.kill(); files.close(); console.log('ALL GOOD'); process.exit(0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
