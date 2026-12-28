// Opens the real Files page in a real browser and uses it like a person would.
const { chromium } = require('/home/claude/hub/node_modules/playwright-core');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');
const P = require('../lib/protocol'), { Folder } = require('../lib/folder'), { Link } = require('../lib/link');
const SITE = '/home/claude/personal-website', KEY = 'k'.repeat(40), PASS = 'orange tractor window lamp', OUT = '/home/claude/shots';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.png': 'image/png' };
(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const web = http.createServer((q, r) => { let f = path.join(SITE, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
        fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } if (f.endsWith('.html')) d = d.toString().replace('connect-src ', 'connect-src http://localhost:4123 ws://localhost:4123 ').replaceAll("'https://login-node-tcxf.onrender.com", "'http://localhost:4123"); r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); r.end(d); }); }).listen(4200);
    const srv = spawn('node', ['server.js'], { cwd: '/home/claude/login-node', env: { ...process.env, PORT: 4123, LOGIN_USERNAME: 'u', LOGIN_PASSWORD: 'p', JWT_SECRET: 's', HUB_KEY: KEY, HUB_TEST_ORIGIN: 'http://localhost:4200' } });
    await new Promise((r) => srv.stdout.once('data', r));
    const { token } = await (await fetch('http://localhost:4123/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"username":"u","password":"p"}' })).json();
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hub-')), 'HubTest'); fs.mkdirSync(path.join(root, 'Classes/Statics'), { recursive: true }); fs.mkdirSync(path.join(root, 'CAD'));
    fs.writeFileSync(path.join(root, 'grocery list.txt'), 'eggs\r\nyogurt\r\n'); fs.copyFileSync(SITE + '/imgs/tempfavicon.png', path.join(root, 'photo.png')); fs.writeFileSync(path.join(root, 'bracket v2.SLDPRT'), Buffer.alloc(3400000, 7)); fs.writeFileSync(path.join(root, '<img src=x onerror=alert(1)>.txt'.replace(/[<>]/g, '_')), 'x');
    const salt = P.random(16), master = await P.deriveMaster(PASS, salt, 600000), folder = new Folder(root, async (p) => fs.renameSync(p, path.join(os.tmpdir(), 'trash-' + Math.random()))); await folder.start();
    const link = new Link({ url: 'ws://localhost:4123/hub/device', hubKey: KEY, master, salt, iterations: 600000, folder, name: 'HubTest', meter: { left: () => 1e12, add() {} } }); link.on('problem', console.error);
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }); const pg = await ctx.newPage(); const errors = [];
    pg.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); pg.on('pageerror', (e) => errors.push(String(e)));
    await pg.goto('http://localhost:4200/login/files/'); await pg.waitForURL(/login\/$/); console.log('no login -> sent to login page');
    await pg.evaluate((t) => localStorage.setItem('token', t), token); errors.length = 0;
    await pg.goto('http://localhost:4200/login/files/'); await pg.waitForSelector('text=Your PC is offline'); await pg.screenshot({ path: OUT + '/1-offline.png' });
    link.start(); await pg.waitForSelector('text=Unlock your files');
    await pg.fill('#files-password', 'nope'); await pg.click('text=Unlock >> nth=-1'); await pg.waitForSelector('text=4 tries left'); await pg.screenshot({ path: OUT + '/2-wrong.png' });
    await pg.fill('#files-password', PASS); await pg.keyboard.press('Enter'); await pg.waitForSelector('#list li'); await pg.screenshot({ path: OUT + '/3-list.png' });
    // edit a file, Windows line endings survive
    await pg.click('text=grocery list.txt'); await pg.waitForSelector('textarea'); await pg.fill('textarea', 'eggs\nrice\n'); await pg.screenshot({ path: OUT + '/4-edit.png' });
    await pg.click('#viewer-save'); await pg.waitForSelector('text=Saved to your PC'); assert.equal(fs.readFileSync(root + '/grocery list.txt', 'utf8'), 'eggs\r\nrice\r\n');
    // changed on the PC meanwhile -> keep both
    await new Promise((r) => setTimeout(r, 20)); fs.writeFileSync(root + '/grocery list.txt', 'PC version'); await pg.fill('textarea', 'web version'); await pg.click('#viewer-save'); await pg.click('#ask >> text=Keep both >> nth=-1'); await pg.waitForSelector('text=grocery list (1).txt');
    assert.equal(fs.readFileSync(root + '/grocery list.txt', 'utf8'), 'PC version'); assert(fs.existsSync(root + '/grocery list (1).txt'));
    await pg.fill('textarea', 'zzz'); await pg.click('#viewer-close'); await pg.waitForSelector('text=Leave without saving?'); await pg.click('#ask >> text=Leave >> nth=-1'); await pg.waitForSelector('#viewer', { state: 'hidden' });
    // upload, name clash, download
    const big = require('crypto').randomBytes(5e6 + 3); await pg.setInputFiles('#picker', [{ name: 'hw1.pdf', mimeType: 'application/pdf', buffer: big }]); await pg.waitForSelector('#list >> text=hw1.pdf'); assert(fs.readFileSync(root + '/hw1.pdf').equals(big));
    await pg.setInputFiles('#picker', [{ name: 'hw1.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF new') }]); await pg.waitForSelector('text=hw1.pdf is already there'); await pg.screenshot({ path: OUT + '/5-clash.png' }); await pg.click('#ask >> text=Replace >> nth=-1'); await pg.waitForFunction(() => !document.querySelector('#transfers li')); await pg.waitForTimeout(300); assert.equal(fs.readFileSync(root + '/hw1.pdf', 'utf8'), '%PDF new');
    const li = (n) => pg.locator('#list li', { hasText: n }); await li('bracket').locator('summary').click(); await pg.screenshot({ path: OUT + '/6-menu.png' });
    const [dl] = await Promise.all([pg.waitForEvent('download'), li('bracket').locator('text=Download').click()]); assert(fs.readFileSync(await dl.path()).equals(Buffer.alloc(3400000, 7)));
    // rename, folders, delete
    await li('hw1.pdf').locator('summary').click(); await li('hw1.pdf').locator('text=Rename').click(); await pg.fill('#ask-input', 'hw2.pdf'); await pg.keyboard.press('Enter'); await pg.waitForSelector('#list >> text=hw2.pdf');
    await li('Classes').locator('.open').click(); await pg.waitForSelector('#list >> text=Statics'); await pg.click('#new-folder'); await pg.fill('#ask-input', 'Dynamics'); await pg.keyboard.press('Enter'); await pg.waitForSelector('#list >> text=Dynamics');
    await li('Dynamics').locator('summary').click(); await li('Dynamics').locator('text=Delete').click(); await pg.click('#ask >> text=Delete >> nth=-1'); await pg.waitForFunction(() => document.querySelectorAll('#list li').length === 1); assert(!fs.existsSync(root + '/Classes/Dynamics'));
    await pg.click('#crumbs >> text=HubTest'); await li('photo.png').locator('.open').click(); await pg.waitForSelector('#viewer-body img'); assert(await pg.evaluate(() => { const i = document.querySelector('#viewer-body img'); return i.decode().then(() => i.naturalWidth > 0); })); await pg.click('#viewer-close');
    await li('bracket').locator('.open').click(); await pg.click('button:has-text("Make a 3D view")'); await pg.waitForSelector("text=SolidWorks isn't installed"); await pg.click('#viewer-close');
    // PC drops and comes back
    link.stop(); await pg.waitForSelector('text=Your PC is offline'); link.start(); await pg.waitForSelector('text=PC connected'); await pg.waitForSelector('#list li');
    // remember me: off by default, survives a reload and a reconnect, Lock and logout forget, old ones expire, new password beats it
    const unlock = async (keep) => { await pg.waitForSelector('text=Unlock your files'); if (keep) await pg.check('#remember'); await pg.screenshot({ path: OUT + '/r-gate.png' }); await pg.fill('#files-password', PASS); await pg.keyboard.press('Enter'); await pg.waitForSelector('#list li'); };
    await pg.reload(); await unlock(true); await pg.reload(); await pg.waitForSelector('#list li'); console.log('remembered after reload');
    link.stop(); await pg.waitForSelector('text=Your PC is offline'); link.start(); await pg.waitForSelector('#list li'); console.log('remembered after PC drop');
    assert.equal(await pg.evaluate(() => Remember.load().then((r) => crypto.subtle.exportKey('raw', r.key).then(() => 'leaked', () => 'hidden'))), 'hidden');
    await pg.click('#lock'); await pg.waitForSelector('text=Unlock your files'); await pg.reload(); await unlock(true);
    await pg.evaluate(() => new Promise((d) => { const o = indexedDB.open('hub-files', 1); o.onsuccess = () => { const t = o.result.transaction('keys', 'readwrite'), s = t.objectStore('keys'), g = s.get('main'); g.onsuccess = () => s.put({ ...g.result, until: Date.now() - 1 }, 'main'); t.oncomplete = () => { o.result.close(); d(); }; }; })); await pg.reload(); await unlock(true); console.log('expired one asks again');
    const s2 = P.random(16); const [oldM, oldS] = [link.master, link.salt]; link.master = await P.deriveMaster('a whole new password', s2, 600000); link.salt = s2; await pg.reload(); await pg.waitForSelector('text=password was changed'); assert.equal(link.wrong, 0); link.master = oldM; link.salt = oldS; await pg.reload(); await unlock(false); await pg.reload(); await pg.waitForSelector('text=Unlock your files'); console.log('changed password asks again, unticked is not remembered'); await unlock(true);
    // phone + dark
    await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(300); await pg.screenshot({ path: OUT + '/7-phone.png' }); console.log('phone sideways scroll:', await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth));
    await pg.click('#theme-toggle'); await pg.waitForTimeout(400); await pg.screenshot({ path: OUT + '/8-phone-dark.png' });
    await pg.click('#lock'); await pg.waitForSelector('text=Unlock your files'); assert.equal(await pg.locator('#list li').count(), 0);
    console.log('errors:', errors);
    await pg.setViewportSize({ width: 1280, height: 800 }); await pg.route('**/localhost:4123/**', async (r) => { const res = await r.fetch(); r.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } }); }); await pg.click('#theme-toggle');
    await pg.goto('http://localhost:4200/login/files/'); await pg.waitForSelector('text=Unlock your files'); await pg.check('#remember'); await pg.fill('#files-password', PASS); await pg.keyboard.press('Enter'); await pg.waitForSelector('#list li'); await pg.goto('http://localhost:4200/login/dashboard/'); await pg.click('text=Log Out'); await pg.waitForURL(/login\/$/); await pg.evaluate((t) => localStorage.setItem('token', t), token); await pg.goto('http://localhost:4200/login/files/'); await pg.waitForSelector('text=Unlock your files'); console.log('logging out forgets'); await pg.goto('http://localhost:4200/login/dashboard/'); await pg.waitForTimeout(900); await pg.screenshot({ path: OUT + '/9-dash.png' }); await pg.goto('http://localhost:4200/home/'); await pg.waitForTimeout(1500); await pg.screenshot({ path: OUT + '/10-about.png', fullPage: true });
    link.stop(); srv.kill(); await b.close(); web.close(); console.log('ALL GOOD');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
