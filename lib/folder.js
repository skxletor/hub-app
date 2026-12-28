// Everything that touches the shared folder. Every path goes through here,
// and nothing outside the folder can be reached.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const TEMP = '.hub-temp';
const VIEWS = '.hub-views';           // 3D views of SolidWorks files
const HIDDEN = new Set([TEMP, VIEWS, 'desktop.ini', 'thumbs.db', '.ds_store']);
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;
const MAX_CHUNK = 512 * 1024;
const MAX_FILE = 2 * 1024 ** 3;
const MAX_LIST = 5000;

class HubError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new HubError(code, message); };

function checkName(name) {
    if (typeof name !== 'string' || !name || name.length > 200) fail('name', 'That name is empty or too long.');
    if (name === '.' || name === '..' || /[<>:"|?*\\/\u0000-\u001f]/.test(name)) fail('name', 'Names can\'t use < > : " | ? * \\ or /');
    if (/[. ]$/.test(name)) fail('name', "Names can't end with a space or a dot.");
    if (RESERVED.test(name)) fail('name', 'Windows keeps that name for itself. Pick another.');
    if (name.toLowerCase() === TEMP) fail('name', 'The hub uses that name. Pick another.');
    return name;
}

const exists = (p) => fsp.lstat(p).then((s) => s, (e) => { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; });

class Folder {
    // trash(path) moves something to the Recycle Bin.
    constructor(root, trash) {
        this.root = root;
        this.trash = trash;
        this.uploads = new Map();
    }

    async start() {
        this.real = await fsp.realpath(this.root);
        const temp = path.join(this.real, TEMP);
        const s = await exists(temp);
        if (s && s.isSymbolicLink()) await fsp.unlink(temp);
        else if (s) await fsp.rm(temp, { recursive: true, force: true });
    }

    inside(real) {
        const rel = path.relative(this.real, real);
        return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
    }

    // Website path ("Classes/Statics/hw1.pdf") -> real path on this PC.
    async find(rel, { mustExist = true } = {}) {
        if (typeof rel !== 'string' || rel.length > 2000) fail('path', 'Bad path.');
        const parts = rel === '' ? [] : rel.split('/').map(checkName);
        const full = path.join(this.real, ...parts);
        const s = await exists(full);
        if (!s) {
            if (mustExist) fail('missing', "That's not there anymore. Refresh the list.");
            const parent = await fsp.realpath(path.dirname(full)).catch(() => fail('missing', 'That folder is gone. Refresh the list.'));
            if (!this.inside(parent)) fail('path', "That's outside your shared folder.");
            return path.join(parent, path.basename(full));
        }
        // Shortcuts (links) could point anywhere, so check where it really leads.
        const real = await fsp.realpath(full).catch(() => fail('missing', 'That link is broken.'));
        if (!this.inside(real)) fail('path', "That's outside your shared folder.");
        return s.isSymbolicLink() ? full : real;
    }

    async list(rel) {
        const dir = await this.find(rel);
        const items = await fsp.readdir(dir, { withFileTypes: true }).catch((e) => e.code === 'ENOTDIR' ? fail('path', "That's a file, not a folder.") : Promise.reject(e));
        const out = [];
        let more = false;
        for (const item of items) {
            if (HIDDEN.has(item.name.toLowerCase()) || item.name.startsWith('~$')) continue;      // ~$ = "this file is open" markers
            if (out.length >= MAX_LIST) { more = true; break; }
            try {
                checkName(item.name);
                const full = path.join(dir, item.name);
                if (item.isSymbolicLink() && !this.inside(await fsp.realpath(full))) continue;
                const s = await fsp.stat(full);
                if (!s.isFile() && !s.isDirectory()) continue;
                out.push({ name: item.name, dir: s.isDirectory(), ...(item.isSymbolicLink() ? { link: true } : {}), size: s.isFile() ? s.size : 0, time: Math.floor(s.mtimeMs) });
            } catch { /* locked or oddly named: leave it out */ }
        }
        return { items: out, more };
    }

    async stat(rel) {
        const s = await fsp.stat(await this.find(rel));
        if (!s.isFile()) fail('path', "That's a folder, not a file.");
        return { size: s.size, time: Math.floor(s.mtimeMs) };
    }

    // The 3D view of a SolidWorks file, if there's one that matches its current version.
    viewPath(rel) { return `${VIEWS}/${rel}.step`; }
    async viewOf(rel, item) {
        const s = await fsp.lstat(path.join(this.real, VIEWS, ...rel.split('/')) + '.step').catch(() => null);
        if (!s || !s.isFile() || !s.size || Math.abs(s.mtimeMs - item.time) > 2000) return null;
        return { size: s.size, time: Math.floor(s.mtimeMs) };
    }
    async saveView(rel, from, time) {
        const to = path.join(this.real, VIEWS, ...rel.split('/').map(checkName)) + '.step';
        await fsp.mkdir(path.dirname(to), { recursive: true });
        if (!this.inside(await fsp.realpath(path.dirname(to)))) fail('path', "That's outside your shared folder.");
        await fsp.copyFile(from, to + '.new');
        await fsp.utimes(to + '.new', new Date(time), new Date(time));
        await fsp.rename(to + '.new', to);
    }

    async read(rel, offset, length, time) {
        const file = await this.find(rel);
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || length > MAX_CHUNK) fail('path', 'Bad request.');
        const h = await fsp.open(file, 'r');
        try {
            const s = await h.stat();
            if (!s.isFile()) fail('path', "That's a folder, not a file.");
            const now = Math.floor(s.mtimeMs);
            if (time !== undefined && time !== now) fail('changed', 'The file changed while it was loading. Try again.');
            const body = new Uint8Array(Math.min(length, Math.max(0, s.size - offset)));
            let at = 0;
            while (at < body.length) {
                const { bytesRead } = await h.read(body, at, body.length - at, offset + at);
                if (!bytesRead) break;
                at += bytesRead;
            }
            return { size: s.size, time: now, body: body.subarray(0, at) };
        } finally { await h.close(); }
    }

    // Uploads go to a temp file first, so a dropped connection never leaves
    // half a file where the real one was.
    // mode: 'new' (stop if the name is taken), 'replace', or 'both'.
    async uploadStart(owner, { dir, name, size, mode, time }) {
        checkName(name);
        if (!['new', 'replace', 'both'].includes(mode)) fail('path', 'Bad request.');
        if (!Number.isSafeInteger(size) || size < 0) fail('path', 'Bad request.');
        if (size > MAX_FILE) fail('size', 'That file is over 2 GB, which is too big to send this way.');
        const mine = [...this.uploads.values()].filter((u) => u.owner === owner);
        if (mine.length >= 4) fail('busy', 'Too many uploads at once.');
        const parent = await this.find(dir);
        if (!(await fsp.stat(parent)).isDirectory()) fail('path', "That's a file, not a folder.");
        await this.checkTarget(path.join(parent, name), mode, time);
        const disk = await fsp.statfs(this.real).catch(() => null);
        if (disk && size > disk.bavail * disk.bsize - 200 * 1024 * 1024) fail('size', "Your PC doesn't have enough free space for that.");

        const temp = path.join(this.real, TEMP);
        await fsp.mkdir(temp, { recursive: true });
        const id = crypto.randomUUID();
        const file = path.join(temp, id);
        const handle = await fsp.open(file, 'wx');
        this.uploads.set(id, { owner, dir, name, size, mode, time, file, handle, got: new Map(), bytes: 0 });
        return { upload: id };
    }

    async checkTarget(target, mode, time) {
        const s = await exists(target);
        if (!s) return null;
        if (mode === 'new') fail('exists', 'There is already something with that name.');
        if (mode === 'replace') {
            if (!s.isFile()) fail('exists', "A folder has that name, so it can't be replaced.");
            if (time !== undefined && time !== Math.floor(s.mtimeMs)) fail('changed', 'This file changed on your PC after you opened it.');
        }
        return s;
    }

    upload(owner, id) {
        const u = this.uploads.get(id);
        if (!u || u.owner !== owner) fail('missing', 'That upload was cancelled. Try again.');
        return u;
    }

    async uploadPart(owner, id, offset, body) {
        const u = this.upload(owner, id);
        if (!Number.isSafeInteger(offset) || offset < 0 || !body.length || body.length > MAX_CHUNK || offset + body.length > u.size || u.got.has(offset)) fail('path', 'Bad request.');
        u.got.set(offset, body.length);
        await u.handle.write(body, 0, body.length, offset);
        u.bytes += body.length;
    }

    async uploadEnd(owner, id) {
        const u = this.upload(owner, id);
        this.uploads.delete(id);
        try {
            let at = 0;
            while (u.got.has(at)) at += u.got.get(at);
            if (at !== u.size || u.bytes !== u.size) fail('path', 'Part of the file went missing. Try again.');
            await u.handle.sync();
            await u.handle.close();
            const parent = await this.find(u.dir);
            let target = path.join(parent, u.name);
            if (u.mode === 'both') target = await this.freeName(parent, u.name);
            const old = await this.checkTarget(target, u.mode, u.time);
            if (old) await this.trash(target);       // the old version stays in the Recycle Bin
            await fsp.link(u.file, target).then(() => fsp.unlink(u.file), async (e) => {
                if (e.code === 'EEXIST') fail('exists', 'There is already something with that name.');
                await fsp.rename(u.file, target);    // some drives (like USB sticks) can't link
            });
            const s = await fsp.stat(target);
            return { name: path.basename(target), size: s.size, time: Math.floor(s.mtimeMs) };
        } catch (e) {
            await u.handle.close().catch(() => {});
            await fsp.rm(u.file, { force: true }).catch(() => {});
            throw e;
        }
    }

    async freeName(parent, name) {
        const ext = path.extname(name);
        const stem = name.slice(0, name.length - ext.length);
        for (let n = 0; n < 1000; n++) {
            const target = path.join(parent, n ? `${stem} (${n})${ext}` : name);
            if (!await exists(target)) return target;
        }
        fail('exists', 'Too many files with that name.');
    }

    async uploadCancel(owner, id) {
        for (const [key, u] of this.uploads) {
            if (u.owner !== owner || (id && key !== id)) continue;
            this.uploads.delete(key);
            await u.handle.close().catch(() => {});
            await fsp.rm(u.file, { force: true }).catch(() => {});
        }
    }

    async makeFolder(rel, name) {
        if (typeof rel !== 'string') fail('path', 'Bad path.');
        const target = await this.find(rel ? `${rel}/${checkName(name)}` : checkName(name), { mustExist: false });
        await fsp.mkdir(target).catch((e) => e.code === 'EEXIST' ? fail('exists', 'There is already something with that name.') : Promise.reject(e));
    }

    async rename(rel, name) {
        if (!rel) fail('path', "The shared folder itself can't be renamed here.");
        const from = await this.find(rel);
        const to = path.join(path.dirname(from), checkName(name));
        if (to === from) return;
        const onlyCase = to.toLowerCase() === from.toLowerCase();
        if (!onlyCase && await exists(to)) fail('exists', 'There is already something with that name.');
        await fsp.rename(from, to);
    }

    async remove(rel) {
        if (!rel) fail('path', "The shared folder itself can't be deleted here.");
        await this.trash(await this.find(rel));
    }
}

module.exports = { Folder, HubError, checkName, MAX_CHUNK };
