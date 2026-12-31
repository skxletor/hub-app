// End-to-end check: real login server + real hub engine + a pretend website.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require('ws');
const P = require('../lib/protocol');
const { Folder } = require('../lib/folder');
const { Link } = require('../lib/link');

const PORT = 4123, KEY = 'k'.repeat(40), PASS = 'orange tractor window lamp';
const ORIGIN = 'https://justinprichardson.com';
const SERVER = process.env.LOGIN_NODE || '/home/claude/login-node';
let srv, link, root, outside, master, trashed = [], token;
const salt = P.random(16);
const meter = { limit: 1e12, used: 0, left() { return this.limit - this.used; }, add(n) { this.used += n; } };

async function until(fn, ms = 8000) { const t = Date.now(); while (!await fn()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 30)); } }
function startServer() {
    srv = spawn('node', ['server.js'], { cwd: SERVER, env: { ...process.env, PORT, LOGIN_USERNAME: 'u', LOGIN_PASSWORD: 'p', JWT_SECRET: 's3cret', HUB_KEY: KEY }, stdio: 'inherit' });
    return until(() => fetch(`http://localhost:${PORT}/`).then((r) => r.ok, () => false));
}
const login = (password, headers = {}) => fetch(`http://localhost:${PORT}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ username: 'u', password }) });

class Site {
    static async open(tok = token, origin = ORIGIN) {
        const s = new Site(); s.in = []; s.wake = () => {};
        s.ws = new WebSocket(`ws://localhost:${PORT}/hub/web`, { origin });
        s.ws.on('message', (d, bin) => { s.in.push(bin ? new Uint8Array(d) : JSON.parse(d)); s.wake(); });
        s.closed = new Promise((r) => s.ws.on('close', (c) => { s.isClosed = true; s.wake(); r(c); }));
        s.ws.on('error', () => {});
        await new Promise((r, j) => { s.ws.on('open', r); s.ws.on('unexpected-response', (_, res) => j(new Error('http ' + res.statusCode))); });
        s.ws.send(tok); s.first = await s.next(); return s;
    }
    async next() { await until(() => this.in.length || this.isClosed); if (!this.in.length) throw new Error('closed'); return this.in.shift(); }
    async unlock(password) {
        const mine = P.random(32);
        this.ws.send(P.packet(P.KIND.HELLO, { random: P.b64(mine) }));
        let m = await this.next(); if (m[0] === P.KIND.REFUSED) return P.parse(m);
        const c = P.parse(m);
        const k = await P.sessionKeys(password === PASS ? master : await P.deriveMaster(password, P.unb64(c.salt), c.iterations), mine, P.unb64(c.random));
        this.ws.send(P.packet(P.KIND.PROOF, await P.prove(k, 'site')));
        m = await this.next(); if (m[0] === P.KIND.REFUSED) return P.parse(m);
        assert(await P.checkProof(k, 'hub', m.slice(1)));
        this.seal = P.sealer(k.toHub); this.unseal = P.opener(k.toSite); return { ok: true };
    }
    async ask(h, body) { this.ws.send(await this.seal({ id: 1, ...h }, body)); const r = await this.unseal(await this.next()); return { ...r.header, body: r.body }; }
    async put(dir, name, data, extra = {}) {
        const s = await this.ask({ do: 'uploadStart', dir, name, size: data.length, mode: 'new', ...extra }); if (!s.ok) return s;
        for (let o = 0; o < data.length; o += 512 * 1024) { const r = await this.ask({ do: 'uploadPart', upload: s.upload, offset: o }, data.subarray(o, o + 512 * 1024)); if (!r.ok) return r; }
        return this.ask({ do: 'uploadEnd', upload: s.upload });
    }
}

before(async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
    root = path.join(base, 'shared'); outside = path.join(base, 'private');
    fs.mkdirSync(path.join(root, 'Classes'), { recursive: true }); fs.mkdirSync(outside);
    fs.writeFileSync(path.join(root, 'notes.txt'), 'hello'); fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
    fs.symlinkSync(outside, path.join(root, 'sneaky')); fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'sneaky.txt'));
    master = await P.deriveMaster(PASS, salt, 600000);
    await startServer();
    token = (await (await login('p')).json()).token;
    const folder = new Folder(root, async (p) => { trashed.push(p); fs.renameSync(p, path.join(base, 'trash-' + trashed.length)); });
    await folder.start();
    link = new Link({ url: `ws://localhost:${PORT}/hub/device`, hubKey: KEY, master, salt, iterations: 600000, folder, meter, name: 'PC' });
    link.on('problem', (e) => console.error('problem', e));
    link.start(); await until(() => link.state === 'on');
});
after(() => { link.stop(); srv.kill(); });

test('only valid logins, the right website and the right hub key get through', async () => {
    assert.equal(await Site.open('garbage').then((s) => s.closed, () => 4401), 4401);
    await assert.rejects(Site.open(token, 'https://evil.example'), /403/);
    const bad = new Link({ ...link, url: link.url, hubKey: 'x'.repeat(40) }); bad.stopped = true; bad.start();
    await until(() => bad.state === 'waiting'); assert.equal(bad.detail, 'key'); bad.stop();
    const st = await fetch(`http://localhost:${PORT}/hub/status`); assert.equal(st.status, 401);
    const st2 = await fetch(`http://localhost:${PORT}/hub/status`, { headers: { Authorization: token } }); assert.deepEqual(await st2.json(), { online: true });
});
test('no files without the Files password', async () => {
    const s = await Site.open(); s.seal = P.sealer((await P.sessionKeys(P.random(32), P.random(32), P.random(32))).toHub);
    s.ws.send(await s.seal({ id: 1, do: 'list', path: '' })); await s.closed;
});
test('list, read, and folders', async () => {
    const s = await Site.open(); assert(s.first.online); assert.deepEqual(await s.unlock(PASS), { ok: true });
    const l = await s.ask({ do: 'list', path: '' }); assert.deepEqual(l.items.map((i) => i.name).sort(), ['Classes', 'notes.txt']);
    const r = await s.ask({ do: 'read', path: 'notes.txt', offset: 0, length: 100 }); assert.equal(Buffer.from(r.body).toString(), 'hello');
    assert((await s.ask({ do: 'makeFolder', path: 'Classes', name: 'Statics' })).ok);
    assert.equal((await s.ask({ do: 'makeFolder', path: 'Classes', name: 'Statics' })).code, 'exists');
    assert((await s.ask({ do: 'rename', path: 'Classes/Statics', name: 'Dynamics' })).ok);
    // Deleting from the website is off, for files and folders.
    for (const p of ['Classes/Dynamics', 'notes.txt']) { const no = await s.ask({ do: 'remove', path: p }); assert.equal(no.ok, false); assert.match(no.message || no.error || JSON.stringify(no), /can't be deleted/); }
    assert.equal(trashed.length, 0); assert.deepEqual((await s.ask({ do: 'list', path: '' })).items.map((i) => i.name).sort(), ['Classes', 'notes.txt']); assert.deepEqual((await s.ask({ do: 'list', path: 'Classes' })).items.map((i) => i.name), ['Dynamics']);
    s.ws.close();
});
test('nothing outside the folder can be reached', async () => {
    const s = await Site.open(); await s.unlock(PASS);
    for (const p of ['..', '../private/secret.txt', 'Classes/../../private/secret.txt', '/etc/passwd', 'C:\\Windows', 'C:/Windows', '..\\private', 'sneaky', 'sneaky/secret.txt', 'sneaky.txt', './notes.txt', 'notes.txt/', 'notes.txt::$DATA', 'CON', 'nul.txt', 'a\u0000b', '.hub-temp', 5, null, {}]) {
        for (const h of [{ do: 'read', offset: 0, length: 10 }, { do: 'list' }, { do: 'remove' }, { do: 'rename', name: 'x' }, { do: 'makeFolder', name: 'x' }]) {
            const r = await s.ask({ ...h, path: p }); assert.equal(r.ok, false, `${h.do} ${p}`);
        }
    }
    for (const n of ['../x', 'a/b', 'a\\b', 'x.', 'COM1', '', 'a:b']) assert.equal((await s.ask({ do: 'uploadStart', dir: '', name: n, size: 1, mode: 'new' })).ok, false, n);
    for (const d of ['sneaky', '..', '../private']) assert.equal((await s.ask({ do: 'uploadStart', dir: d, name: 'x', size: 1, mode: 'new' })).ok, false, d);
    for (const p of ['', undefined]) for (const d of ['remove', 'rename']) assert.equal((await s.ask({ do: d, path: p, name: 'x' })).ok, false);
    assert.deepEqual(fs.readdirSync(outside), ['secret.txt']); s.ws.close();
});
test('uploads: big file matches, no accidental overwrite, edit conflicts are caught', async () => {
    const s = await Site.open(); await s.unlock(PASS);
    const big = require('crypto').randomBytes(30 * 1024 * 1024 + 7); const t = Date.now();
    assert((await s.put('Classes', 'big.bin', big)).ok); assert(fs.readFileSync(path.join(root, 'Classes/big.bin')).equals(big)); console.log('30 MB up in', Date.now() - t, 'ms');
    assert((await s.put('', 'empty.txt', new Uint8Array(0))).ok); assert.equal(fs.statSync(path.join(root, 'empty.txt')).size, 0);
    assert.equal((await s.put('', 'notes.txt', Buffer.from('x'))).code, 'exists');
    assert.equal((await s.put('', 'notes.txt', Buffer.from('x'), { mode: 'both' })).name, 'notes (1).txt');
    const { time } = await s.ask({ do: 'read', path: 'notes.txt', offset: 0, length: 1 });
    assert((await s.put('', 'notes.txt', Buffer.from('edited'), { mode: 'replace', time })).ok);
    assert.equal(fs.readFileSync(path.join(root, 'notes.txt'), 'utf8'), 'edited'); assert(trashed.some((p) => p.endsWith('notes.txt')));
    assert.equal((await s.put('', 'notes.txt', Buffer.from('late'), { mode: 'replace', time: time - 5 })).code, 'changed');
    const u = await s.ask({ do: 'uploadStart', dir: '', name: 'half.bin', size: 1000, mode: 'new' }); await s.ask({ do: 'uploadPart', upload: u.upload, offset: 0 }, new Uint8Array(400));
    const other = await Site.open(); await other.unlock(PASS); assert.equal((await other.ask({ do: 'uploadPart', upload: u.upload, offset: 400 }, new Uint8Array(600))).ok, false); other.ws.close();
    s.ws.close(); await until(() => fs.readdirSync(path.join(root, '.hub-temp')).length === 0); assert(!fs.existsSync(path.join(root, 'half.bin')));
});
test('copied messages are rejected', async () => {
    const s = await Site.open(); await s.unlock(PASS); const m = await s.seal({ id: 1, do: 'list', path: '' });
    s.ws.send(m); await s.next(); s.ws.send(m); await s.closed;
});
test('monthly data limit stops transfers', async () => {
    const s = await Site.open(); await s.unlock(PASS); const keep = meter.limit; meter.limit = meter.used;
    assert.equal((await s.ask({ do: 'read', path: 'notes.txt', offset: 0, length: 5 })).code, 'limit'); assert((await s.ask({ do: 'list', path: '' })).ok); meter.limit = keep; s.ws.close();
});
test('hub reconnects after the server restarts', async () => {
    const s = await Site.open(); srv.kill(); await s.closed; await until(() => link.state !== 'on'); await startServer(); await until(() => link.state === 'on', 15000);
    const n = await Site.open(); assert.deepEqual(await n.unlock(PASS), { ok: true }); n.ws.close();
});
test('5 wrong Files passwords lock it, even for the right one', async () => {
    const s = await Site.open();
    for (let i = 0; i < 4; i++) assert.equal((await s.unlock('wrong password ' + i)).error, 'password');
    assert.equal((await s.unlock('wrong again')).error, 'locked'); assert.equal((await s.unlock(PASS)).error, 'locked'); s.ws.close();
});
test('5 wrong logins lock that visitor, and faking the address header does not help', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await login('nope', { 'X-Forwarded-For': `${i}.1.1.1, 9.9.9.9` })).status, 401);
    assert.equal((await login('p', { 'X-Forwarded-For': '7.7.7.7, 9.9.9.9' })).status, 429);
    assert.equal((await login('p', { 'X-Forwarded-For': '8.8.8.8' })).status, 200);
});
