// Works with boot.js, which counts starts that never settle and goes back a
// version after two. boot.js can't be updated from here, so its rough edges are
// smoothed over in this file.
const fs = require('fs'), path = require('path');
const parts = (v) => v.split('.').map(Number);
const order = (a, b) => { const x = parts(a), y = parts(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

module.exports = (hub) => {
    const file = path.join(path.dirname(hub.versions), 'boot.json');
    const write = (b) => { try { fs.writeFileSync(file, JSON.stringify(b)); } catch { /* not worth stopping for */ } };
    return {
        // Hub was already running, so this copy is about to close. That isn't a crash.
        extraCopy() {
            try { const b = JSON.parse(fs.readFileSync(file, 'utf8')); if (b.trying === hub.version) write({ ...b, trying: b.count > 1 ? b.trying : '', count: Math.max(0, b.count - 1) }); } catch { /* nothing counted */ }
        },
        // This version works. Keeps the one before it as a backup and clears out the rest.
        healthy() {
            write({ bad: hub.bad, trying: '', count: 0 });
            let older = [];
            try { older = fs.readdirSync(hub.versions).filter((v) => /^\d+\.\d+\.\d+$/.test(v) && order(v, hub.version) < 0).sort(order); } catch { /* no updates yet */ }
            const keep = older.filter((v) => !hub.bad.includes(v)).pop();
            for (const v of older) if (v !== keep) fs.rm(path.join(hub.versions, v), { recursive: true, force: true }, () => {});
        },
    };
};
