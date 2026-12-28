// Makes viewable (STEP) copies of SolidWorks files, using the SolidWorks on this PC.
// The copies live in a hidden folder and get the same date as the original, so
// it's easy to tell when a part has changed and needs a new one.
const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const KIND = { '.sldprt': 1, '.sldasm': 2 };
const kindOf = (p) => KIND[path.extname(p).toLowerCase()];
const BATCH = 10;
const START_MS = 5 * 60 * 1000;
const EACH_MS = 4 * 60 * 1000;
const WHY = {
    open: 'SolidWorks is open on your laptop. Close it there, then try again. (Hub never touches a SolidWorks window you have open.)',
    start: "SolidWorks didn't start on your laptop. Open it there once to make sure it works, then try again.",
    slow: 'SolidWorks took too long, so Hub stopped it.',
    stuck: 'A hidden SolidWorks is stuck on your laptop. Press Ctrl+Shift+Esc there, find SLDWORKS in the list, end it, then try again.',
    newer: 'That file was made with a newer version of SolidWorks than the one on your laptop.',
    file: "SolidWorks couldn't open that file.",
    save: "SolidWorks opened the file but couldn't make a 3D view of it.",
};
const run = (cmd, args) => new Promise((done) => execFile(cmd, args, { windowsHide: true }, (e, out) => done(e ? null : String(out))));

class SolidWorks extends EventEmitter {
    constructor({ folder, script = path.join(__dirname, 'solidworks.ps1'), shell = 'powershell.exe', shellArgs = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'], isOpen }) {
        super();
        Object.assign(this, { folder, script, shell, shellArgs });
        // Open means it has a window. A hidden one left running in the background doesn't count.
        this.isOpen = isOpen || (async () => /SLDWORKS\.exe/i.test(await run('tasklist', ['/FI', 'IMAGENAME eq SLDWORKS.exe', '/NH']) || '')
            && !/HIDDEN/.test(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "if (-not (Get-Process SLDWORKS -ErrorAction SilentlyContinue | Where-Object { [long]$_.MainWindowHandle -ne 0 })) { 'HIDDEN' }"]) || ''));
        this.queue = [];
        this.states = new Map();        // path -> { state, why, time }
    }
    static async installed() {
        return process.platform === 'win32' && !!await run('reg', ['query', 'HKCR\\SldWorks.Application']);
    }

    state(p) { return this.states.get(p) || { state: 'none' }; }
    set(p, s) { this.states.set(p, s); this.emit('state', p, s); }

    async ask(p) {
        const now = this.state(p).state;
        if (now === 'queued' || now === 'working') return;
        this.states.set(p, { state: 'queued' });        // right away, so asking twice only makes one
        let item;
        try { item = await this.folder.stat(p); } catch (e) { this.states.delete(p); throw e; }
        this.set(p, { state: 'queued', time: item.time });
        this.queue.push(p);
        this.work();
    }
    stop() { this.stopped = true; this.queue = []; if (this.child) this.end(); }

    // Closes only the SolidWorks this app started.
    end() {
        if (this.pid) { try { process.kill(this.pid); } catch { /* already gone */ } this.pid = 0; }
        if (this.child) this.child.kill();
    }

    async work() {
        if (this.busy || this.stopped) return;
        this.busy = true;
        while (this.queue.length && !this.stopped) {
            const batch = this.queue.splice(0, BATCH);
            try { await this.convert(batch); }
            catch (e) {
                this.emit('problem', e);
                for (const p of batch) if (['queued', 'working'].includes(this.state(p).state)) this.fail(p, 'file');
            }
        }
        this.busy = false;
    }
    // "said" is SolidWorks' own words, added so a problem can be tracked down.
    fail(p, why, said = '') {
        const more = said.trim() ? ` SolidWorks said: ${said.trim().slice(0, 300)}` : '';
        this.set(p, { ...this.state(p), state: 'failed', code: why, why: (WHY[why] || WHY.file) + more });
    }

    async convert(batch) {
        const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hub-3d-'));
        const jobs = [];
        try {
            for (const p of batch) {
                try {
                    const real = await this.folder.find(p), item = await this.folder.stat(p), type = kindOf(p);
                    let from = real;
                    if (type === 1) {               // parts stand alone, so work on a copy
                        const dir = await fs.promises.mkdtemp(path.join(temp, 'p-'));
                        from = path.join(dir, path.basename(real));
                        await fs.promises.copyFile(real, from);
                    }
                    jobs.push({ p, time: item.time, in: from, out: path.join(temp, `${crypto.randomUUID()}.step`), type });
                } catch { this.fail(p, 'file'); }
            }
            if (jobs.length) await this.drive(jobs, temp);
        } finally { await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {}); }
    }

    async drive(jobs, temp) {
        const list = path.join(temp, 'jobs.json');
        await fs.promises.writeFile(list, JSON.stringify(jobs.map(({ in: i, out, type }) => ({ in: i, out, type }))));
        const ok = [];
        await new Promise((done) => {
            const child = this.child = spawn(this.shell, [...this.shellArgs, this.script, list], { windowsHide: true });
            let text = '', errors = '', timer, borrowed = false, started = false;
            const rest = (why) => { for (const j of jobs) if (['queued', 'working'].includes(this.state(j.p).state) && !ok.includes(j)) this.fail(j.p, why); };
            const wait = (ms) => { clearTimeout(timer); timer = setTimeout(() => {
                const stuck = jobs.find((j) => this.state(j.p).state === 'working' && !ok.includes(j));
                if (stuck) this.fail(stuck.p, 'slow');          // only this one: the others get another go
                else rest(borrowed ? 'stuck' : 'start');
                this.end();
            }, ms); };
            wait(this.startWait || START_MS);
            const line = (l) => {
                const [word, a, b, c] = l.trim().split(' ');
                const job = jobs[Number(a)];
                if (word === 'PID') this.pid = Number(a);
                else if (word === 'INFO') this.emit('note', `Started ${l.trim().slice(5)}`);
                else if (word === 'BORROW') { borrowed = true; wait(this.startWait || 90 * 1000); this.emit('note', 'Found a hidden SolidWorks already running, so using that one'); }
                else if (word === 'NOTE') this.emit('note', `SolidWorks: ${l.trim().slice(5)}`);
                else if (word === 'BUSY') rest('open');
                else if (word === 'STUCK') { rest('stuck'); this.emit('problem', new Error(l)); }
                else if (word === 'NOSTART') { rest('start'); this.emit('problem', new Error(l)); }
                else if (word === 'START' && job) { started = true; wait(this.eachWait || EACH_MS); this.set(job.p, { ...this.state(job.p), state: 'working' }); }
                else if (word === 'TAKEN') { this.pid = 0; this.emit('note', 'You opened something in SolidWorks, so Hub left it running'); }
                else if (word === 'OK' && job) ok.push(job);
                else if (word === 'FAIL' && job) { const newer = b === 'open' && !!(Number(c) & 8192); this.fail(job.p, newer ? 'newer' : b === 'save' ? 'save' : 'file', newer ? '' : l.trim().split(' ').slice(2).join(' ')); }
            };
            child.stdout.on('data', (d) => { text += d; const lines = text.split('\n'); text = lines.pop(); lines.forEach(line); });
            child.stderr.on('data', (d) => { errors = (errors + d).slice(-2000); });
            const finish = () => { clearTimeout(timer); if (text) line(text); if (errors.trim()) this.emit('problem', new Error(errors)); this.child = null; this.pid = 0;
                if (started && !this.stopped) {
                    // SolidWorks quit partway. Blame only the file it was on, and put the rest back in line.
                    for (const j of jobs) if (this.state(j.p).state === 'working' && !ok.includes(j)) this.fail(j.p, 'file', 'SolidWorks closed by itself');
                    this.queue.unshift(...jobs.filter((j) => this.state(j.p).state === 'queued' && !ok.includes(j)).map((j) => j.p));
                }
                done();
            };
            child.on('error', (e) => { errors = String(e); rest('start'); finish(); });
            child.on('close', finish);
        });
        for (const j of ok) {
            try { await this.folder.saveView(j.p, j.out, j.time); this.set(j.p, { state: 'ready', time: j.time }); }
            catch (e) { this.emit('problem', e); this.fail(j.p, 'save'); }
        }
        for (const j of jobs) if (['queued', 'working'].includes(this.state(j.p).state) && !this.queue.includes(j.p)) this.fail(j.p, 'start');
    }

    // Every SolidWorks file that doesn't have an up-to-date view: [{ path, time }]
    async missing() {
        const out = [], queue = [''];
        for (let at = 0; at < queue.length && at < 20000; at++) {
            const dir = queue[at];
            const { items } = await this.folder.list(dir).catch(() => ({ items: [] }));
            for (const i of items) {
                const p = dir ? `${dir}/${i.name}` : i.name;
                if (i.dir) { if (!i.link) queue.push(p); }
                else if (kindOf(p) && !await this.folder.viewOf(p, i)) out.push({ path: p, time: i.time });
            }
        }
        return out;
    }
}

module.exports = { SolidWorks, isSolid: (p) => !!kindOf(p) };
