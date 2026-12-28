// Works through every SolidWorks file that has no 3D view yet, a few at a time.
// It waits for a good moment (you're away, plugged in, SolidWorks closed), unless
// you press "Make them now".
const { EventEmitter } = require('events');

const BATCH = 10;
const TRIES = 2;                                // on its own, a file that fails gets one more go
const HOLD_MS = 30 * 60 * 1000;                 // after SolidWorks itself had trouble
const OPEN_MS = 10 * 60 * 1000;                 // after finding SolidWorks in use
const SCAN_MS = 10 * 60 * 1000;                 // no need to look through the folder more often while waiting
const NOT_THE_FILE = ['open', 'start', 'stuck'];
const rest = (ms) => new Promise((r) => setTimeout(r, ms));

class Views extends EventEmitter {
    // wait() gives back '' for a good moment, or why not: 'off', 'battery', 'using'
    constructor({ solidworks, wait }) {
        super();
        Object.assign(this, { solidworks, wait, tries: new Map(), left: 0, failed: 0, making: false, why: '', holdUntil: 0, holdWhy: 'hold', scanEvery: SCAN_MS, scanned: 0 });
        solidworks.on('state', (p, s) => { if (s.state === 'ready') this.scanned = 0; });
    }
    get status() { return { left: this.left, failed: this.failed, making: this.making, why: this.why }; }
    stop() { this.stopped = true; }

    worthTrying({ path: p, time }) {
        const t = this.tries.get(p), s = this.solidworks.state(p);
        if (s.state === 'failed' && s.time === time && s.code === 'newer') return false;
        return !t || t.time !== time || t.n < TRIES;
    }
    async count() {
        this.scanned = Date.now();
        const all = await this.solidworks.missing(), todo = all.filter((f) => this.worthTrying(f));
        this.left = todo.length;
        this.failed = all.length - todo.length;
        this.emit('change');
        return todo;
    }
    waiting() { return this.wait() || (Date.now() < this.holdUntil ? this.holdWhy : ''); }
    async blocked(now) {
        return (!now && this.waiting()) || (await this.solidworks.isOpen() ? 'open' : '');
    }

    // Makes everything that's missing. Gives back '' or why it stopped.
    async go(now = false) {
        if (this.stopped) return '';
        if (this.running) { if (now) this.now = true; return ''; }
        if (!now && this.waiting() && Date.now() - this.scanned < this.scanEvery) {
            const why = this.waiting();
            if (why !== this.why) { this.why = why; this.emit('change'); }
            return why;
        }
        this.running = true;
        this.now = now;
        if (now) this.tries.clear();
        try {
            let todo = await this.count();
            while (todo.length && !this.stopped) {
                this.why = await this.blocked(this.now);
                if (this.why) return this.why;
                this.making = true;
                this.emit('change');
                const batch = todo.slice(0, BATCH);
                for (const f of batch) {
                    const t = this.tries.get(f.path);
                    this.tries.set(f.path, { time: f.time, n: t && t.time === f.time ? t.n + 1 : 1 });
                    await this.solidworks.ask(f.path).catch(() => {});
                }
                while (this.solidworks.busy && !this.stopped) await rest(300);
                if (this.stopped) return '';
                const trouble = batch.filter((f) => { const s = this.solidworks.state(f.path); return s.state === 'failed' && NOT_THE_FILE.includes(s.code); });
                for (const f of trouble) this.tries.delete(f.path);         // not these files' fault
                todo = await this.count();
                if (trouble.length) {
                    this.holdWhy = this.solidworks.state(trouble[0].path).code === 'open' ? 'open' : 'hold';
                    this.holdUntil = Date.now() + (this.holdWhy === 'open' ? OPEN_MS : HOLD_MS);
                    return this.why = this.holdWhy;
                }
            }
            return this.why = '';
        } finally { this.running = this.making = this.now = false; this.emit('change'); }
    }
}
module.exports = { Views };
