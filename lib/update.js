// Looks for a newer version of the hub on GitHub and downloads it.
// Every file is checked against the fingerprint listed in latest.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = 'skxletor/hub-app';
let source = process.env.HUB_UPDATES || `https://raw.githubusercontent.com/${REPO}/main/`;
const parts = (v) => v.split('.').map(Number);
const newer = (a, b) => { const x = parts(a), y = parts(b); return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0; };

async function get(name, limit) {
    const r = await fetch(source + name.split('/').map(encodeURIComponent).join('/'), { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Update server said ${r.status}`);
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > limit) throw new Error('Update file is too big');
    return body;
}

// Gives back null (nothing new) or { version, notes, files, needsDownload }.
async function check({ version, shell, bad }) {
    // GitHub keeps handing out old copies of "main" for a few minutes. Asking for
    // the exact upload avoids that, and keeps every file from the same version.
    if (!process.env.HUB_UPDATES) {
        try {
            const r = await fetch(`https://api.github.com/repos/${REPO}/commits/main`, { headers: { Accept: 'application/vnd.github.sha', 'User-Agent': 'hub-app' }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
            const id = r.ok ? (await r.text()).trim() : '';
            source = `https://raw.githubusercontent.com/${REPO}/${/^[0-9a-f]{40}$/.test(id) ? id : 'main'}/`;
        } catch { /* "main" still works, just a few minutes behind */ }
    }
    const raw = await get('latest.json', 256 * 1024);
    if (!raw) return null;
    const m = JSON.parse(raw);
    if (!/^\d+\.\d+\.\d+$/.test(m.version) || !newer(m.version, version) || bad.includes(m.version)) return null;
    return { version: m.version, notes: String(m.notes || '').slice(0, 1000), files: m.files, needsDownload: m.shell > shell };
}

async function install(update, versions) {
    const dir = path.join(versions, update.version);
    await fs.promises.rm(dir, { recursive: true, force: true });
    for (const f of update.files) {
        if (!/^[\w@.-]+(\/[\w@.-]+)*$/.test(f.path) || f.path.split('/').some((p) => /^\.+$/.test(p))) throw new Error('Bad file name in update');
        const body = await get(f.path, 5 * 1024 * 1024);
        if (!body || crypto.createHash('sha256').update(body).digest('hex') !== f.sha256) throw new Error(`${f.path} didn't download correctly`);
        const to = path.join(dir, ...f.path.split('/'));
        await fs.promises.mkdir(path.dirname(to), { recursive: true });
        await fs.promises.writeFile(to, body);
    }
    if (!update.files.some((f) => f.path === 'main.js')) throw new Error('Update is missing parts');
    await fs.promises.writeFile(path.join(dir, '.complete'), '');
}

module.exports = { check, install };
