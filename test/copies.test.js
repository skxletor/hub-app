// The Backblaze part, against a stand-in storage server (moto).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const P = require('../lib/protocol'), { Folder } = require('../lib/folder'), { B2 } = require('../lib/b2'), { Copies } = require('../lib/copies');
const PORT = 5055; let s3, b2, base, root, folder, c, memory, log = [], trashed = [];
const until = async (fn, ms = 15000) => { const t = Date.now(); while (!await fn()) { if (Date.now() - t > ms) throw new Error('timed out ' + fn); await new Promise((r) => setTimeout(r, 40)); } };
const salt = P.random(16), master = P.random(32);
const make = (o = {}) => { const x = new Copies({ b2, master, salt, iterations: 600000, folder, name: 'HubTest', cap: 9e9, memory, ...o }); x.on('activity', (t) => log.push(t)); x.on('problem', (e) => console.error('PROBLEM', e)); return x; };
const settle = async (x = c) => { x.soon(0); await new Promise((r) => setTimeout(r, 60)); await until(() => !x.busy && !x.again && x.status.state !== 'working'); assert.equal(x.status.state, 'ok', x.status.text); };
const readIndex = async (m = master) => { const { front, boxed } = P.unpackIndex(new Uint8Array(await b2.get('v1/index'))); assert.equal(front.salt, P.b64(salt)); return JSON.parse(require('zlib').gunzipSync(await P.unbox(await P.storageKey(m), 'index', boxed))); };
const readCopy = async (p) => { const f = (await readIndex()).files[p], k = await P.storageKey(master), out = []; for (let n = 0; n < f.n; n++) out.push(await P.unbox(k, `file:${f.id}:${n}:${f.n}`, new Uint8Array(await b2.get(`v1/f/${f.id}/${n}`)))); return Buffer.concat(out); };
const edit = async (e, body, id = crypto.randomUUID()) => { const k = await P.storageKey(master); await b2.put(`v1/in/${id}/b`, Buffer.from(await P.box(k, `in:${id}:b`, body))); await b2.put(`v1/in/${id}/h`, Buffer.from(await P.box(k, `in:${id}:h`, Buffer.from(JSON.stringify({ made: Date.now(), ...e }))))); return id; };
const put = (p, d) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), d); };
const mtime = (p) => Math.floor(fs.statSync(path.join(root, p)).mtimeMs);

before(async () => {
    s3 = spawn('python3', ['-m', 'moto.server', '-p', String(PORT)], { stdio: 'ignore' });
    await until(() => fetch(`http://localhost:${PORT}/`).then(() => true, () => false));
    b2 = new B2({ keyId: 'k', appKey: 's', bucket: 'bkt', endpoint: `localhost:${PORT}`, scheme: 'http' });
    await b2.request('PUT', ''); await b2.request('PUT', '', { query: { versioning: '' }, body: '<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>' });
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-')); root = path.join(base, 'HubTest'); fs.mkdirSync(root);
    put('notes.txt', 'hello'); put('Classes/hw.txt', 'hw'); put('Classes/Statics/a.txt', 'aa'); put('Private/tax secrets.txt', 'NOT STARRED');
    folder = new Folder(root, async (p) => { trashed.push(p); fs.renameSync(p, path.join(base, 't' + trashed.length)); }); await folder.start();
    memory = { stars: ['Classes'], done: [] }; c = make(); await c.start(); await settle();
});
after(() => { c.stop(); s3.kill(); });

test('starred files are copied, others only listed, and nothing readable is stored', async () => {
    const i = await readIndex(); assert.deepEqual(Object.keys(i.files).sort(), ['Classes/Statics/a.txt', 'Classes/hw.txt']); assert(i.tree[''].some((x) => x[0] === 'notes.txt')); assert.equal((await readCopy('Classes/hw.txt')).toString(), 'hw');
    for (const o of await b2.list('')) { const d = (o.key + (await b2.get(o.key)).toString('latin1')); for (const w of ['notes', 'Classes', 'tax', 'HubTest']) assert(!d.includes(w), `${w} readable in ${o.key}`); }
    assert.deepEqual(c.mark('Classes'), { star: 'own', copied: false }); assert.deepEqual(c.mark('Classes/hw.txt'), { star: 'folder', copied: true }); assert.deepEqual(c.mark('notes.txt'), {});
});
test('changes, big files, unstarring, and old pieces are cleaned up', async () => {
    const big = crypto.randomBytes(20 * 1024 * 1024 + 5); put('Classes/big.bin', big); put('Classes/hw.txt', 'hw version 2'); put('Classes/empty.txt', ''); await settle();
    assert((await readCopy('Classes/big.bin')).equals(big)); assert.equal((await readCopy('Classes/hw.txt')).toString(), 'hw version 2'); assert.equal((await readCopy('Classes/empty.txt')).length, 0);
    const count = async () => (await b2.list('v1/f/')).length; assert.equal(await count(), 3 + 3); fs.rmSync(path.join(root, 'Classes/big.bin')); await settle(); assert.equal(await count(), 3);
    c.star('Classes', false); c.star('notes.txt', true); await settle(); assert.deepEqual(Object.keys((await readIndex()).files), ['notes.txt']); assert.equal(await count(), 1); c.star('Classes', true); await settle();
    const xml = await (await b2.request('GET', '', { query: { versions: '', prefix: 'v1/' } })).text(); assert.equal((xml.match(/<Version>/g) || []).length, (await b2.list('v1/')).length, 'old versions must really be gone');
});
test('copy everything covers root files, new files and new folders, and can be turned off', async () => {
    const was = [...memory.stars]; c.star('', true); await settle(); assert.deepEqual(memory.stars, ['']); const walk = (d = '') => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => e.name === '.hub-temp' ? [] : e.isDirectory() ? walk(d + e.name + '/') : [d + e.name]);
    assert.deepEqual(Object.keys((await readIndex()).files).sort(), walk().sort()); assert.equal(c.mark('notes.txt').star, 'folder'); put('brand new/x.txt', '1'); put('y.txt', '2'); await settle(); assert.deepEqual(Object.keys((await readIndex()).files).sort(), walk().sort());
    fs.rmSync(path.join(root, 'brand new'), { recursive: true }); fs.rmSync(path.join(root, 'y.txt')); c.star('', false); await settle(); assert.equal((await b2.list('v1/f/')).length, 0); for (const s of was) c.star(s, true); await settle();
});
test('storage limit holds, and says what did not fit', async () => {
    const m2 = { stars: ['Classes', 'notes.txt'], done: [] }; c.cap = 100; put('Classes/large.bin', Buffer.alloc(500)); await settle(); assert.deepEqual(c.status.skipped, [['Classes/large.bin', 'full']]); assert(c.status.used <= 100); fs.rmSync(path.join(root, 'Classes/large.bin')); c.cap = 9e9; await settle(); assert.deepEqual(c.status.skipped, []);
});
test('edits made while away come back, once, without losing anything', async () => {
    c.stop(); const t = mtime('notes.txt');
    const e1 = await edit({ kind: 'save', dir: '', name: 'notes.txt', time: t, made: 1 }, Buffer.from('first')); await edit({ kind: 'save', dir: '', name: 'notes.txt', time: t, made: 2, replaces: [e1] }, Buffer.from('from website'));
    await edit({ kind: 'new', dir: 'Classes/Dynamics', name: 'new.txt', made: 3 }, Buffer.from('brand new')); await edit({ kind: 'new', dir: 'Classes', name: 'hw.txt', made: 4 }, Buffer.from('same name'));
    const th = mtime('Classes/Statics/a.txt'); await edit({ kind: 'save', dir: 'Classes/Statics', name: 'a.txt', time: th, made: 5 }, Buffer.from('web side')); await new Promise((r) => setTimeout(r, 20)); put('Classes/Statics/a.txt', 'pc side');
    c = make(); await c.start(); await settle(); const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
    assert.equal(rd('notes.txt'), 'from website'); assert.equal(rd('Classes/Dynamics/new.txt'), 'brand new'); assert.equal(rd('Classes/hw.txt'), 'hw version 2'); assert.equal(rd('Classes/hw (1).txt'), 'same name'); assert.equal(rd('Classes/Statics/a.txt'), 'pc side'); assert.equal(rd('Classes/Statics/a (1).txt'), 'web side');
    assert.equal((await b2.list('v1/in/')).length, 0); assert.equal((await readCopy('notes.txt')).toString(), 'from website'); assert(trashed.some((p) => p.endsWith('notes.txt')));
});
test('replayed, fake, swapped and escaping edits do nothing bad', async () => {
    const id = memory.done.at(-1); await edit({ kind: 'new', dir: '', name: 'replay.txt' }, Buffer.from('x'), id); const wrong = crypto.randomUUID(); await b2.put(`v1/in/${wrong}/h`, Buffer.from(crypto.randomBytes(90))); await b2.put(`v1/in/${wrong}/b`, Buffer.from('zz'));
    await edit({ kind: 'new', dir: '../..', name: 'out.txt' }, Buffer.from('escape')); await settle();
    assert(!fs.existsSync(path.join(root, 'replay.txt'))); assert(!fs.existsSync(path.join(base, 'out.txt'))); assert(!fs.existsSync(path.join(base, '..', 'out.txt'))); assert(fs.existsSync(path.join(root, 'out.txt'))); await c.clear(wrong);
    const k = await P.storageKey(master), i = await readIndex(), [a, b] = [i.files['Classes/hw.txt'], i.files['notes.txt']]; await assert.rejects(P.unbox(k, `file:${a.id}:0:1`, new Uint8Array(await b2.get(`v1/f/${b.id}/0`))));
});
test('restart does not upload again; a new password redoes everything; turning off wipes', async () => {
    c.stop(); const before = (await b2.list('v1/f/')).map((o) => o.key).sort(); c = make(); await c.start(); await settle(); assert.deepEqual((await b2.list('v1/f/')).map((o) => o.key).sort(), before);
    c.renamed('Classes', 'School'); fs.renameSync(path.join(root, 'Classes'), path.join(root, 'School')); await settle(); assert(memory.stars.includes('School')); assert((await readIndex()).files['School/hw.txt']); c.stop();
    const nm = P.random(32); c = make({ master: nm }); await c.start(); await settle(); assert.equal((await b2.list('v1/f/')).some((o) => before.includes(o.key)), false); await assert.rejects(readIndex()); assert((await readIndex(nm)).files['notes.txt']);
    await c.wipe(); assert.equal((await b2.list('')).length, 0);
});
test('storage going away is retried, not fatal', async () => {
    const dead = new B2({ ...b2, endpoint: 'localhost:1' }); const x = make({ b2: dead, memory: { stars: [], done: [] } }); await x.start(); await until(() => x.status.state === 'error', 20000); assert.equal(x.status.text, 'network'); x.stop();
});
