const { test } = require('node:test'); const assert = require('node:assert'); const fs = require('fs'), os = require('os'), path = require('path');
const { Folder } = require('../lib/folder'), { SolidWorks } = require('../lib/solidworks');
const STEP = '/home/claude/v3d/node_modules/occt-import-js/test/testfiles/simple-basic-cube/cube.stp';
const step = fs.existsSync(STEP) ? STEP : (() => { const find = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? find(d + '/' + e.name) : /\.(stp|step)$/i.test(e.name) ? [d + '/' + e.name] : []); return find('/home/claude/v3d/node_modules/occt-import-js/test/testfiles')[0]; })();
process.env.DOTNET_SYSTEM_GLOBALIZATION_INVARIANT = '1'; process.env.REAL_SCRIPT = path.join(__dirname, '../lib/solidworks.ps1'); process.env.FAKE_STEP = step;
const until = async (fn, ms = 60000) => { const t = Date.now(); while (!await fn()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 50)); } };
async function setup(mode = '', o = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-')); process.env.FAKE_SW = mode; process.env.FAKE_LOG = root + '.log'; fs.writeFileSync(root + '.log', ''); fs.mkdirSync(root + "/Classes & Joe's $x", { recursive: true });
    const f = new Folder(root, async () => {}); await f.start(); const problems = [], s = new SolidWorks({ folder: f, shell: '/tmp/pwsh/pwsh', shellArgs: ['-NoProfile', '-NonInteractive', '-File'], script: path.join(__dirname, 'fake-solidworks.ps1'), isOpen: async () => false, ...o }); s.on('problem', (e) => problems.push(e.message));
    return { root, f, s, problems, log: () => fs.readFileSync(root + '.log', 'utf8'), idle: () => until(() => !s.busy) };
}
test('parts and assemblies are converted, originals untouched, SolidWorks closed after', async () => {
    const { root, f, s, log, idle } = await setup(); const d = "Classes & Joe's $x/"; const p1 = d + 'bracket é (v2).SLDPRT', p2 = d + 'whole thing.sldasm';
    for (const p of [p1, p2]) { fs.writeFileSync(path.join(root, p), 'SW'); fs.utimesSync(path.join(root, p), new Date(1.7e12 + 123.4), new Date(1.7e12 + 123.4)); }
    fs.writeFileSync(path.join(root, d + '~$bracket.SLDPRT'), ''); assert.deepEqual((await s.missing()).sort(), [p1, p2].sort()); await Promise.all([s.ask(p1), s.ask(p2), s.ask(p1)]); await idle();
    for (const p of [p1, p2]) { assert.equal(s.state(p).state, 'ready', s.state(p).why); const i = await f.stat(p), v = await f.viewOf(p, i); assert(v); assert.equal(v.size, fs.statSync(step).size); const r = await f.read(f.viewPath(p), 0, 20); assert(Buffer.from(r.body).toString().startsWith('ISO-10303')); assert.equal(fs.readFileSync(path.join(root, p), 'utf8'), 'SW'); }
    assert(!(await f.list('')).items.some((i) => i.name.startsWith('.hub'))); assert.deepEqual(await s.missing(), []); const l = log(); assert(/open type=1 options=3 .*hub-3d-/.test(l), 'parts are opened from a temp copy'); assert(l.includes('open type=2 options=3 ' + path.join(root, p2))); assert.equal((l.match(/^close/gm) || []).length, 2); assert(l.trim().endsWith('exit visible=False'));
    fs.writeFileSync(path.join(root, p1), 'SW2'); assert.equal(await f.viewOf(p1, await f.stat(p1)), null); assert.deepEqual(await s.missing(), [p1]); assert.equal(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('hub-3d-')).length, 0);
});
test('problems are explained and one bad file does not stop the rest', async () => {
    const { root, s, idle } = await setup(); for (const n of ['newer', 'broken', 'nosave', 'fine']) fs.writeFileSync(`${root}/${n}.SLDPRT`, 'x'); for (const n of ['newer', 'broken', 'nosave', 'fine']) await s.ask(n + '.SLDPRT'); await idle();
    assert.match(s.state('newer.SLDPRT').why, /newer version/); assert.match(s.state('broken.SLDPRT').why, /couldn't open/); assert.match(s.state('nosave.SLDPRT').why, /couldn't make/); assert.equal(s.state('fine.SLDPRT').state, 'ready'); assert.deepEqual(await s.missing(), []);
});
test('an open SolidWorks is never touched; a missing or stuck one is handled', async () => {
    let t = await setup('open'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /is open/); assert.equal(t.log(), ''); assert.deepEqual(await t.s.missing(), ['a.SLDPRT']);
    t = await setup('open'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /is open/); assert.equal(t.log(), '');
    // a hidden one with nothing open is used and left running; one with files open is left alone; a frozen one is explained
    t = await setup('ghost'); const notes = []; t.s.on('note', (n) => notes.push(n)); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.equal(t.s.state('a.SLDPRT').state, 'ready', t.s.state('a.SLDPRT').why); assert(!/exit|stopped/.test(t.log())); assert(notes.some((n) => /hidden SolidWorks/.test(n)));
    t = await setup('ghostdocs'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /is open/); assert.equal(t.log(), '');
    t = await setup('ghosthang'); t.s.startWait = 4000; fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /hidden SolidWorks is stuck/); assert.equal(t.log(), '');
    // either way of opening works on its own, and if neither does, SolidWorks' own words are shown
    t = await setup('oldway'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.equal(t.s.state('a.SLDPRT').state, 'ready', t.s.state('a.SLDPRT').why);
    t = await setup('noway'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /couldn't open.*said:.*GetOpenDocSpec: Element not found.*OpenDoc6: Type mismatch/);
    // a hidden one that won't say whether it has files open is left alone; a busy one is asked again
    t = await setup('ghostmute'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /hidden SolidWorks is stuck/); assert.equal(t.log(), '');
    t = await setup('busy'); const said = []; t.s.on('note', (n) => said.push(n)); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.equal(t.s.state('a.SLDPRT').state, 'ready'); assert.deepEqual(said, ['Started SolidWorks 34.1.0']);
    // ours is cleaned up if it won't quit
    t = await setup('lingers'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.equal(t.s.state('a.SLDPRT').state, 'ready'); assert.match(t.log(), /exit[^]*stopped 999999/);
    t = await setup('broken'); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /didn't start/);
    t = await setup('', { shell: '/no/such/program' }); fs.writeFileSync(t.root + '/a.SLDPRT', 'x'); await t.s.ask('a.SLDPRT'); await t.idle(); assert.match(t.s.state('a.SLDPRT').why, /didn't start/);
    t = await setup(); fs.writeFileSync(t.root + '/hang.SLDPRT', 'x'); await t.s.ask('hang.SLDPRT'); await until(() => t.s.state('hang.SLDPRT').state === 'working'); t.s.pid = 0; t.s.stop(); await t.idle(); assert.equal(t.s.state('hang.SLDPRT').state, 'failed');
    await assert.rejects(t.s.ask('../x.SLDPRT')); await assert.rejects(t.s.ask('nothing.SLDPRT'));
});
