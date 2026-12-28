// Keeps scrambled copies of starred files in Backblaze, so they can be opened
// while this PC is off, and brings back edits made on the website meanwhile.
//
//   v1/index          the list of everything (names, sizes) and where copies are
//   v1/f/<id>/<n>     pieces of a file
//   v1/in/<id>/h, b   an edit made while the PC was off: details, and contents
const { EventEmitter } = require('events');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const P = require('./protocol');
const { HubError, MAX_CHUNK } = require('./folder');
const { isSolid } = require('./solidworks');

const PIECE = 8 * 1024 * 1024;
const BIGGEST = 500 * 1000 * 1000;
const MOST_ITEMS = 20000;
// A star on '' means the whole shared folder.
const under = (p, star) => star === '' || p === star || p.startsWith(star + '/');

class Copies extends EventEmitter {
    // settings: { b2, master, salt, iterations, folder, name, cap, memory }
    // memory: { stars: [], done: [] } is saved by the app after every 'memory' event.
    constructor(settings) {
        super();
        Object.assign(this, settings);
        this.status = { state: 'working', text: '', used: 0, left: 0, skipped: [] };
        this.stopped = false;
    }

    async start() {
        this.key = await P.storageKey(this.master);
        try {
            // Tells us right away when something in the folder changes.
            this.watcher = fs.watch(this.folder.real, { recursive: true }, () => this.soon(5000));
            this.watcher.on('error', () => {});
        } catch { /* the regular check below still catches changes */ }
        this.timer = setInterval(() => this.soon(0), 10 * 60 * 1000);
        this.soon(0);
    }
    stop() {
        this.stopped = true;
        if (this.watcher) this.watcher.close();
        clearInterval(this.timer);
        clearTimeout(this.next);
    }
    soon(ms) {
        if (this.stopped) return;
        if (this.busy) { this.again = true; return; }
        // Never push back a check that's already coming up sooner.
        const due = Date.now() + ms;
        if (this.next && this.due <= due) return;
        clearTimeout(this.next);
        this.due = due;
        this.next = setTimeout(() => { this.next = null; this.run(); }, ms);
    }
    say(change) { Object.assign(this.status, change); this.emit('status'); }

    // ---- Stars ----
    // For the website's list. "copy" says where an up-to-date copy is, so the
    // website can fetch it from Backblaze instead of through Render.
    mark(p, item) {
        const own = this.memory.stars.includes(p);
        const star = own ? 'own' : this.memory.stars.some((s) => under(p, s)) ? 'folder' : undefined;
        const f = this.index && this.index.files[p];
        const fresh = f && (!item || (f.size === item.size && f.time === item.time));
        return star ? { star, copied: !!fresh, ...(fresh && item ? { copy: { id: f.id, n: f.n } } : {}) } : {};
    }
    // Where an up-to-date copy is, if there is one.
    copyOf(p, item) {
        const f = this.index && this.index.files[p];
        return f && f.size === item.size && f.time === item.time ? { copy: { id: f.id, n: f.n } } : {};
    }
    star(p, on) {
        this.memory.stars = this.memory.stars.filter((s) => s !== p && !(on && under(s, p)));
        if (on && !this.memory.stars.some((s) => under(p, s))) this.memory.stars.push(p);
        this.say({ state: 'working', text: 'Checking for changes', left: 0 });
        this.emit('memory');
        this.soon(500);
    }
    renamed(from, name) {
        const to = [...from.split('/').slice(0, -1), name].join('/');
        this.memory.stars = this.memory.stars.map((s) => (under(s, from) ? to + s.slice(from.length) : s));
        this.say({ state: 'working', text: 'Checking for changes', left: 0 });
        this.emit('memory');
        this.soon(500);
    }

    async run() {
        if (this.busy || this.stopped) return;
        this.busy = true;
        this.again = false;
        let retry = 0;
        try {
            this.say({ state: 'working', text: 'Checking for changes' });
            if (!this.index) await this.open();
            await this.collect();
            await this.pass();
            if (!this.stopped && !this.again) this.say({ state: 'ok', text: '', left: 0 });
        } catch (e) {
            if (!this.stopped) {
                const refused = e.status === 401 || e.status === 403;
                this.say({ state: 'error', text: refused ? 'key' : 'network', left: 0 });
                if (!refused && !(e instanceof TypeError) && e.name !== 'TimeoutError') this.emit('problem', e);
                retry = refused ? 10 * 60 * 1000 : 60 * 1000;
            }
        }
        this.busy = false;
        if (this.again) this.soon(2000);
        else if (retry) this.soon(retry);
    }

    async open() {
        const raw = await this.b2.get('v1/index');
        let index = null;
        if (raw) {
            try {
                const { front, boxed } = P.unpackIndex(new Uint8Array(raw));
                if (front.salt === P.b64(this.salt)) index = JSON.parse(zlib.gunzipSync(await P.unbox(this.key, 'index', boxed)));
            } catch { /* made with an older password: start over */ }
        }
        this.index = index || { v: 1, files: {}, tree: {} };
        this.shape = index ? this.shapeOf(index) : '';
        // Clear out pieces nothing points to (an upload that got cut off, or an old password).
        const keep = new Set(Object.values(this.index.files).map((f) => f.id));
        for (const o of await this.b2.list('v1/f/')) if (!keep.has(o.key.split('/')[2])) await this.b2.remove(o.key);
        this.count();
    }
    shapeOf(i) { return crypto.createHash('sha256').update(JSON.stringify([i.name, i.tree, i.files, i.more])).digest('hex'); }
    count() { this.say({ used: Object.values(this.index.files).reduce((n, f) => n + f.size, 0) }); }

    async commit() {
        const shape = this.shapeOf(this.index);
        if (shape === this.shape) return;
        this.index.made = Date.now();
        const boxed = await P.box(this.key, 'index', zlib.gzipSync(JSON.stringify(this.index)));
        const old = this.index.version;
        const version = await this.b2.put('v1/index', Buffer.from(P.packIndex({ v: 1, salt: P.b64(this.salt), iterations: this.iterations }, boxed)));
        this.shape = shape;
        if (old && version) await this.b2.remove('v1/index', old).catch(() => {});
        this.index.version = version;
    }

    // Looks at the whole folder: names for the list, and starred files to copy.
    async look() {
        const stars = this.memory.stars, tree = {}, want = new Map();
        let total = 0, more = false;
        const near = (d) => stars.some((s) => under(d, s) || under(s, d) || d === '');
        const queue = [['', 0]], later = [];
        while (queue.length || later.length) {
            const [dir, depth] = queue.length ? queue.shift() : later.shift();
            const starred = stars.some((s) => under(dir, s));
            if (total >= MOST_ITEMS && !near(dir)) { more = true; continue; }
            let items;
            try { items = (await this.folder.list(dir)).items; } catch { continue; }
            tree[dir] = [];
            for (const i of items) {
                const p = dir ? `${dir}/${i.name}` : i.name;
                tree[dir].push(i.dir ? [i.name, -1, i.time] : [i.name, i.size, i.time]);
                total++;
                if (i.dir) { if (!i.link && depth < 40) (near(p) ? queue : later).push([p, depth + 1]); }
                else if (starred || stars.includes(p)) want.set(p, i);
            }
            if (this.stopped) break;
        }
        // A starred SolidWorks file brings its 3D view along.
        for (const [p, i] of [...want]) {
            const v = isSolid(p) && await this.folder.viewOf(p, i);
            if (v) want.set(this.folder.viewPath(p), v);
        }
        return { tree, want, more };
    }

    async pass() {
        const { tree, want, more } = await this.look();
        if (this.stopped) return;
        const files = this.index.files, trash = [], skipped = [];
        const drop = (p) => { trash.push(files[p]); delete files[p]; };
        for (const p of Object.keys(files)) if (!want.has(p)) drop(p);
        Object.assign(this.index, { tree, more, name: this.name });

        const todo = [...want].filter(([p, i]) => !files[p] || files[p].size !== i.size || files[p].time !== i.time).sort((a, b) => a[1].size - b[1].size);
        let left = todo.length, used = Object.values(files).reduce((n, f) => n + f.size, 0), since = Date.now();
        const flush = async () => {
            await this.commit();                     // the new list first, then throw out what it no longer needs
            for (const f of trash.splice(0)) await this.throwOut(f);
            since = Date.now();
        };
        if (trash.length) await flush();
        for (const [p, item] of todo) {
            if (this.stopped) return;
            this.say({ text: `Copying ${p}`, left: left-- });
            const had = files[p] ? files[p].size : 0;
            if (item.size > BIGGEST) { skipped.push([p, 'big']); if (files[p]) drop(p); continue; }
            if (used - had + item.size > this.cap) { skipped.push([p, 'full']); if (files[p]) { drop(p); used -= had; } continue; }
            const made = await this.copy(p, item);
            if (!made) { skipped.push([p, 'busy']); continue; }     // open in another program, or still changing
            if (files[p]) trash.push(files[p]);
            files[p] = made;
            used += item.size - had;
            this.count();
            if (Date.now() - since > 20000) await flush();
        }
        await flush();
        this.say({ skipped });
        this.count();
        if (skipped.some(([, why]) => why === 'busy')) setTimeout(() => this.soon(0), 60000).unref?.();
    }

    async copy(p, item) {
        const id = crypto.randomUUID(), pieces = Math.max(1, Math.ceil(item.size / PIECE)), versions = [];
        try {
            for (let n = 0; n < pieces; n++) {
                if (this.stopped) throw new HubError('stopped', '');
                const parts = [], end = Math.min(item.size, (n + 1) * PIECE);
                for (let at = n * PIECE; at < end; at += MAX_CHUNK) {
                    const r = await this.folder.read(p, at, Math.min(MAX_CHUNK, end - at), item.time);
                    if (r.size !== item.size) throw new HubError('changed', '');
                    parts.push(r.body);
                }
                versions.push(await this.b2.put(`v1/f/${id}/${n}`, Buffer.from(await P.box(this.key, `file:${id}:${n}:${pieces}`, P.join(...parts)))));
            }
            const now = await this.folder.read(p, 0, 0, item.time);      // still the same file?
            if (now.size !== item.size) throw new HubError('changed', '');
            return { id, n: pieces, size: item.size, time: item.time, versions };
        } catch (e) {
            await this.throwOut({ id, n: versions.length, versions }).catch(() => {});
            if (e instanceof HubError || ['EBUSY', 'EPERM', 'EACCES', 'ENOENT'].includes(e.code)) return null;
            throw e;
        }
    }
    async throwOut(f) { for (let n = 0; n < f.n; n++) await this.b2.remove(`v1/f/${f.id}/${n}`, f.versions[n]); }

    // ---- Edits made while this PC was off ----
    async collect() {
        const waiting = await this.b2.list('v1/in/');
        const heads = [];
        for (const o of waiting) {
            const [, , id, part] = o.key.split('/');
            if (part === 'h') heads.push(id);
            else if (!waiting.some((w) => w.key === `v1/in/${id}/h`) && Date.now() - o.time > 24 * 3600 * 1000) await this.b2.remove(o.key);
        }
        const edits = [];
        for (const id of heads) {
            if (this.memory.done.includes(id)) { await this.clear(id); continue; }      // already saved; never twice
            try {
                const raw = await this.b2.get(`v1/in/${id}/h`);
                edits.push({ id, ...JSON.parse(Buffer.from(await P.unbox(this.key, `in:${id}:h`, new Uint8Array(raw)))) });
            } catch (e) {
                if (e.status || e instanceof TypeError) throw e;
                if (!this.odd) { this.odd = true; this.emit('activity', "Couldn't open an edit made with a different Files password"); }
            }
        }
        const replaced = new Set(edits.flatMap((e) => e.replaces || []));
        for (const e of edits.sort((a, b) => a.made - b.made)) {
            if (!replaced.has(e.id)) {
                const raw = await this.b2.get(`v1/in/${e.id}/b`);
                if (!raw) continue;
                const saved = await this.apply(e, await P.unbox(this.key, `in:${e.id}:b`, new Uint8Array(raw)));
                this.emit('activity', `Saved ${saved} (changed on the website while this PC was off)`);
                this.emit('caught-up', saved);
            }
            this.memory.done = [...this.memory.done, e.id].slice(-500);
            this.emit('memory');
            await this.clear(e.id);
        }
    }
    clear(id) { return this.b2.remove(`v1/in/${id}/h`).then(() => this.b2.remove(`v1/in/${id}/b`)); }

    async apply(e, body) {
        const f = this.folder;
        let dir = '';
        try {
            for (const part of e.dir ? e.dir.split('/') : []) {
                await f.makeFolder(dir, part).catch((x) => { if (x.code !== 'exists') throw x; });
                dir = dir ? `${dir}/${part}` : part;
            }
            await f.list(dir);
        } catch { dir = ''; }
        const put = async (mode, time) => {
            const { upload } = await f.uploadStart('copies', { dir, name: e.name, size: body.length, mode, time });
            try {
                for (let at = 0; at < body.length; at += MAX_CHUNK) await f.uploadPart('copies', upload, at, body.subarray(at, at + MAX_CHUNK));
                return (await f.uploadEnd('copies', upload)).name;
            } catch (x) { await f.uploadCancel('copies', upload); throw x; }
        };
        // If this PC's copy also changed, both are kept.
        const name = e.kind === 'save'
            ? await put('replace', e.time).catch((x) => (['changed', 'exists'].includes(x.code) ? put('both') : Promise.reject(x)))
            : await put('both');
        return dir ? `${dir}/${name}` : name;
    }

    // Deletes every copy, for when the feature is turned off.
    async wipe() {
        this.stop();
        while (this.busy) await new Promise((r) => setTimeout(r, 100));
        for (const o of await this.b2.list('v1/')) await this.b2.remove(o.key);
    }
}

module.exports = { Copies };
