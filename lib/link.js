// The line between this PC and the login server. The PC makes the call, so
// nothing on it is opened up to the internet.
const { EventEmitter } = require('events');
const WebSocket = require('ws');
const P = require('./protocol');
const { HubError, MAX_CHUNK } = require('./folder');
const { isSolid } = require('./solidworks');

const OPEN = 1, DATA = 2, CLOSE = 3;
const MAX_WRONG = 5;
const LOCK_MS = 15 * 60 * 1000;
const PROOF_WAIT_MS = 60 * 1000;
const MAX_QUEUE = 64;

class Link extends EventEmitter {
    // settings: { url, hubKey, master, salt, iterations, folder, meter, name }
    // meter: { left(), add(bytes) } keeps track of the monthly data limit.
    constructor(settings) {
        super();
        Object.assign(this, settings);
        this.visits = new Map();
        this.wrong = 0;
        this.lockedUntil = 0;
        this.wait = 1000;
        this.state = 'off';
        this.stopped = true;
    }

    setState(state, detail = '') {
        if (this.state === state && this.detail === detail) return;
        this.state = state;
        this.detail = detail;
        this.emit('state', state, detail);
    }

    start() { this.stopped = false; this.connect(); }

    stop() {
        this.stopped = true;
        clearTimeout(this.retry);
        clearInterval(this.watch);
        this.dropAll();
        if (this.ws) { this.ws.removeAllListeners(); this.ws.on('error', () => {}); this.ws.terminate(); this.ws = null; }
        this.setState('off');
    }

    connect() {
        if (this.stopped) return;
        this.setState('connecting', this.detail);
        const ws = this.ws = new WebSocket(this.url, {
            headers: { Authorization: `Bearer ${this.hubKey}` },
            handshakeTimeout: 70000,        // a sleeping Render server needs about a minute
            maxPayload: 700 * 1024,
        });
        let problem = '';
        ws.on('unexpected-response', (req, res) => {
            problem = res.statusCode === 401 ? 'key' : res.statusCode === 404 ? 'old-server' : `error ${res.statusCode}`;
            req.destroy();
            ws.emit('close');
        });
        ws.on('error', (e) => { problem = problem || (/ENOTFOUND|EAI_AGAIN|ENETUNREACH/.test(e.code) ? 'offline' : 'unreachable'); });
        ws.on('open', () => {
            this.wait = 1000;
            this.lastHeard = Date.now();
            this.setState('on');
            clearInterval(this.watch);
            // The server pings every 25 seconds. Silence means the line is dead (laptop slept, Wi-Fi changed).
            this.watch = setInterval(() => { if (Date.now() - this.lastHeard > 65000) ws.terminate(); }, 10000);
        });
        ws.on('ping', () => { this.lastHeard = Date.now(); });
        ws.on('message', (data) => { this.lastHeard = Date.now(); this.onMessage(data); });
        ws.once('close', () => {
            clearInterval(this.watch);
            this.dropAll();
            if (this.stopped || this.ws !== ws) return;
            this.setState('waiting', problem || 'dropped');
            this.retry = setTimeout(() => this.connect(), this.wait + Math.random() * 500);
            this.wait = Math.min(this.wait * 2, 60000);
        });
    }

    reconnectNow() {
        if (this.stopped || this.state === 'on') return;
        clearTimeout(this.retry);
        this.wait = 1000;
        if (this.state === 'waiting') this.connect();
    }

    dropAll() {
        for (const id of [...this.visits.keys()]) this.drop(id);
    }

    drop(id, tellServer) {
        const v = this.visits.get(id);
        if (!v) return;
        this.visits.delete(id);
        v.gone = true;
        clearTimeout(v.timer);
        this.folder.uploadCancel(id).catch(() => {});
        if (tellServer) this.send(CLOSE, id);
        if (v.keysOk) this.emit('visitors', this.count());
    }

    count() { return [...this.visits.values()].filter((v) => v.keysOk).length; }

    send(kind, id, payload) {
        if (!this.ws || this.ws.readyState !== 1) return;
        const head = Buffer.alloc(5);
        head.writeUInt8(kind, 0);
        head.writeUInt32BE(id, 1);
        this.ws.send(payload ? Buffer.concat([head, payload]) : head);
    }

    onMessage(data) {
        if (!Buffer.isBuffer(data) || data.length < 5) return;
        const kind = data.readUInt8(0), id = data.readUInt32BE(1);
        if (kind === OPEN) {
            this.drop(id);
            const v = { id, queue: Promise.resolve(), waiting: 0 };
            this.visits.set(id, v);
            return;
        }
        if (kind === CLOSE) return this.drop(id);
        const v = this.visits.get(id);
        if (kind !== DATA || !v) return;
        if (++v.waiting > MAX_QUEUE) return this.drop(id, true);
        const message = new Uint8Array(data.subarray(5));
        // One at a time per visitor, in order.
        v.queue = v.queue.then(async () => {
            v.waiting--;
            if (!v.gone) await this.handle(v, message);
        }).catch(() => this.drop(id, true));
    }

    refuse(v, error, extra = {}) {
        this.send(DATA, v.id, P.packet(P.KIND.REFUSED, { error, ...extra }));
    }

    lockedFor() { return Math.max(0, this.lockedUntil - Date.now()); }

    async handle(v, message) {
        const kind = message[0];

        if (kind === P.KIND.HELLO) {
            if (this.lockedFor()) return this.refuse(v, 'locked', { wait: this.lockedFor() });
            const siteRandom = P.unb64(P.parse(message).random);
            if (siteRandom.length !== 32) throw new Error('bad hello');
            const hubRandom = P.random(32);
            v.keysOk = false;
            v.keys = await P.sessionKeys(this.master, siteRandom, hubRandom);
            clearTimeout(v.timer);
            v.timer = setTimeout(() => { if (!v.keysOk) v.keys = null; }, PROOF_WAIT_MS);
            return this.send(DATA, v.id, P.packet(P.KIND.CHALLENGE, {
                random: P.b64(hubRandom), salt: P.b64(this.salt), iterations: this.iterations,
            }));
        }

        if (kind === P.KIND.PROOF) {
            const keys = v.keys;
            if (!keys || v.keysOk) return this.refuse(v, 'again');
            v.keys = null;                          // each challenge gets one try
            if (this.lockedFor()) return this.refuse(v, 'locked', { wait: this.lockedFor() });
            if (!await P.checkProof(keys, 'site', message.slice(1))) {
                this.wrong++;
                this.emit('activity', 'Wrong Files password');
                if (this.wrong >= MAX_WRONG) {
                    this.wrong = 0;
                    this.lockedUntil = Date.now() + LOCK_MS;
                    this.emit('activity', 'Too many wrong passwords. Locked for 15 minutes');
                    return this.refuse(v, 'locked', { wait: LOCK_MS });
                }
                return this.refuse(v, 'password', { left: MAX_WRONG - this.wrong });
            }
            this.wrong = 0;
            clearTimeout(v.timer);
            v.open = P.opener(keys.toHub);
            v.seal = P.sealer(keys.toSite);
            v.keysOk = true;
            this.send(DATA, v.id, P.packet(P.KIND.WELCOME, await P.prove(keys, 'hub')));
            this.emit('activity', 'Files opened from the website');
            this.emit('visitors', this.count());
            return;
        }

        if (kind !== P.KIND.SEALED || !v.keysOk) throw new Error('unexpected message');
        const { header, body } = await v.open(message);     // throws (and hangs up) if tampered with
        let reply, replyBody;
        try {
            this.meter.add(message.length);
            const out = await this.run(v, header, body);
            replyBody = out && out.body;
            reply = { ...out, body: undefined, id: header.id, ok: true };
        } catch (e) {
            if (!(e instanceof HubError)) this.emit('problem', e);
            const text = e instanceof HubError ? e.message
                : ['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? "Your PC won't allow that. The file may be open in another program."
                    : e.code === 'ENOSPC' ? 'Your PC is out of space.'
                        : 'Something went wrong on your PC. Try again.';
            reply = { id: header.id, ok: false, code: e instanceof HubError ? e.code : 'other', error: text };
        }
        const sealed = await v.seal(reply, replyBody);
        this.meter.add(sealed.length);
        if (!v.gone) this.send(DATA, v.id, sealed);
    }

    async run(v, h, body) {
        const f = this.folder;
        const note = (text) => this.emit('activity', text);
        const overLimit = () => {
            if (this.meter.left() <= 0) throw new HubError('limit', "You've hit this month's data limit. You can raise it in the hub app.");
        };
        switch (h.do) {
            case 'info': return { name: this.name, chunk: MAX_CHUNK, dataLeft: this.meter.left() };
            case 'list': {
                const r = await f.list(h.path);
                if (this.copies) for (const i of r.items) Object.assign(i, this.copies.mark(h.path ? `${h.path}/${i.name}` : i.name, i));
                for (const i of r.items) {
                    const p = h.path ? `${h.path}/${i.name}` : i.name;
                    const v = !i.dir && isSolid(p) && await f.viewOf(p, i);
                    if (v) i.view = { ...v, ...(this.copies ? this.copies.copyOf(f.viewPath(p), v) : {}) };
                }
                return { ...r, stars: !!this.copies };
            }
            // Making a 3D view takes a while, so the website asks, then checks back.
            case 'makeView':
                if (!isSolid(h.path)) throw new HubError('path', "That isn't a SolidWorks part or assembly.");
                if (!this.solidworks) throw new HubError('solidworks', "SolidWorks isn't installed on your laptop, so Hub can't make a 3D view of this. Save an STL or STEP copy next to it instead.");
                await this.solidworks.ask(h.path);
                return note(`Making a 3D view of ${h.path}`), {};
            case 'viewState': return this.solidworks ? this.solidworks.state(h.path) : { state: 'none' };
            case 'star':
                if (!this.copies) throw new HubError('stars', 'Set up "When this PC is off" in the hub app first.');
                await f.find(h.path);
                this.copies.star(h.path, !!h.on);
                return note(`${h.on ? 'Starred' : 'Unstarred'} ${h.path}`), {};
            case 'read':
                overLimit();
                if (h.offset === 0) note(`Opened ${String(h.path).replace(/^\.hub-views\/(.*)\.step$/, '$1 in 3D')}`);
                return f.read(h.path, h.offset, h.length, h.time);
            case 'uploadStart':
                overLimit();
                if (h.size > this.meter.left()) throw new HubError('limit', "That file is bigger than what's left of this month's data limit.");
                return f.uploadStart(v.id, h);
            case 'uploadPart': overLimit(); return f.uploadPart(v.id, h.upload, h.offset, body);
            case 'uploadEnd': { const r = await f.uploadEnd(v.id, h.upload); note(`Saved ${r.name}`); return r; }
            case 'uploadCancel': return f.uploadCancel(v.id, h.upload || '-');
            case 'makeFolder': await f.makeFolder(h.path, h.name); return note(`Made folder ${h.name}`), {};
            case 'rename': await f.rename(h.path, h.name); if (this.copies) this.copies.renamed(h.path, h.name); return note(`Renamed ${h.path} to ${h.name}`), {};
            // Taken out on purpose in 1.8.3: files can only be deleted on this PC.
            case 'remove': throw new HubError('path', "Files can't be deleted from the website. Delete it on your PC instead.");
            default: throw new HubError('path', "The hub app doesn't know how to do that. It may need an update.");
        }
    }
}

module.exports = { Link };
