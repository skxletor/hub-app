// Watches the open windows while a timer runs, and works out which parts of blocked
// ones you can see. It looks only at each app's name, its window's title and where
// it is, and none of that is saved or sent anywhere.
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BROWSERS = /^(chrome|msedge|firefox|brave|opera|opera_gx|vivaldi|arc|zen|librewolf|chromium)$/i;
const squash = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "Cats - YouTube - Google Chrome" -> ["Cats", "YouTube"]
function parts(title) {
    const t = title.replace(/[\u200b-\u200f\u202a-\u202e]/g, '')
        .replace(/\s+[-—–]\s+(Google Chrome|Chromium|Microsoft Edge|Mozilla Firefox|Brave|Opera( GX)?|Vivaldi|Zen Browser|LibreWolf)\b.*$/i, '')
        .replace(/\s+[-—–]\s+(Personal|Work|Profile \d+|InPrivate)$/i, '').replace(/ and \d+ more pages?$/i, '').replace(/^\(\d+\+?\)\s*/, '');
    return t.split(/\s+[-|•·—–/]\s+|:\s+/).map((s) => s.trim()).filter(Boolean);
}
// Gives back the blocked thing's name, or ''.
// youtube: true means it's allowed right now, so a video called "Instagram vs Reddit" is fine too.
function match({ app, title }, { sites, apps, youtube }) {
    if (BROWSERS.test(app)) {
        const p = parts(title), first = p[0] || '', last = p[p.length - 1] || '';
        if (/^(Google Search|Search|Bing)$/i.test(last) || (youtube && /^YouTube$/i.test(last))) return '';
        return sites.find((s) => {
            if (s.length < 3) return p.length > 1 ? last.toLowerCase() === s.toLowerCase() : false;
            if (/ music$/i.test(last) && !/ music$/i.test(s)) return false;           // YouTube Music is fine while working
            const name = new RegExp(`^${escape(s)}(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])${escape(s)}$`, 'iu');
            return name.test(first) || name.test(last) || (/^reddit$/i.test(s) && /^r\/\w+$/.test(last));
        }) || '';
    }
    const name = squash(app), t = squash(title);
    return apps.find((a) => { const n = squash(a); return n.length > 2 && (name.includes(n) || t.startsWith(n)) && !/^(obsidian|code|explorer|sldworks)$/.test(name); }) || '';
}

// What's left of a box after taking out the boxes on top of it, as smaller boxes.
function cut(box, tops) {
    let left = [box];
    for (const t of tops) left = left.flatMap((b) => {
        const x1 = Math.max(b.x, t.x), y1 = Math.max(b.y, t.y), x2 = Math.min(b.x + b.width, t.x + t.width), y2 = Math.min(b.y + b.height, t.y + t.height);
        if (x1 >= x2 || y1 >= y2) return [b];
        return [{ x: b.x, y: b.y, width: b.width, height: y1 - b.y }, { x: b.x, y: y2, width: b.width, height: b.y + b.height - y2 },
            { x: b.x, y: y1, width: x1 - b.x, height: y2 - y1 }, { x: x2, y: y1, width: b.x + b.width - x2, height: y2 - y1 }].filter((r) => r.width > 0 && r.height > 0);
    });
    return left;
}
// windows go from the top one down. mine are Hub's own popup and covers.
// Gives back [{ id, name, app, window, tops }] for each blocked window that shows.
function blockedWindows(windows, lists, mine = []) {
    const tops = [], out = [];
    for (const w of windows) {
        if (mine.includes(w.id)) continue;
        const name = w.width >= 200 && w.height >= 200 ? match(w, lists) : '';
        if (name) out.push({ id: w.id, name, app: !BROWSERS.test(w.app), window: w, tops: [...tops] });
        if ((!w.ghost || w.front) && w.title !== 'Program Manager') tops.push(w);
    }
    return out;
}

class Blocker extends EventEmitter {
    constructor({ shell = 'powershell.exe', args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'windows.ps1')] } = {}) { super(); Object.assign(this, { shell, args, windows: [], notes: [] }); }
    get running() { return !!this.child; }
    start() {
        if (this.child) return;
        this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-windows-'));
        this.orders = path.join(this.dir, 'orders.txt');
        const child = this.child = spawn(this.shell, [...this.args, String(process.pid), this.orders], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let text = '', errors = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (d) => {
            text += d;
            const lines = text.split('\n');
            text = lines.pop();
            for (const l of lines) { try { const got = JSON.parse(l); if (Array.isArray(got)) { this.windows = got; this.emit('windows'); } else if (got.problem) this.emit('note', String(got.problem).slice(0, 300)); } catch { /* half a line */ } }
        });
        child.stderr.on('data', (d) => { errors = (errors + d).slice(-1000); });
        const ended = (e) => { if (this.child !== child) return; this.child = null; this.tidy(); this.windows = []; this.emit('windows'); this.emit('problem', e || new Error(errors || 'The window watcher stopped')); };
        child.on('error', ended);
        child.on('close', () => ended());
    }
    tidy() { clearInterval(this.sending); this.sending = null; this.notes = []; if (this.dir) fs.rm(this.dir, { recursive: true, force: true }, () => {}); this.dir = ''; }
    // Lets it turn the sound back on and leave by itself. It also does that if Hub crashes.
    // order('close', 'tuck', 'pause' or 'mute', window), or order('sound') to undo every mute.
    // They wait here until the last note has been picked up.
    order(what, on = '') {
        if (!this.child || !/^[\w.-]*$/.test(on)) return;
        this.notes.push(`${what} ${on}`.trim());
        const send = () => {
            if (!this.notes.length) { clearInterval(this.sending); this.sending = null; return; }
            try {
                if (fs.existsSync(this.orders)) return;
                fs.writeFileSync(this.orders + '.new', this.notes.join('\n'));
                fs.renameSync(this.orders + '.new', this.orders);
                this.notes = [];
            } catch { /* try again in a moment */ }
        };
        send();
        this.sending = this.sending || setInterval(send, 100);
    }
    stop() {
        const c = this.child, { dir, orders } = this;
        if (!c) return;
        this.child = null;
        this.windows = [];
        this.dir = '';
        this.tidy();
        // It might be reading its last note right now, so keep trying until this one is in.
        const quit = () => { try { fs.writeFileSync(orders + '.new', 'quit'); fs.renameSync(orders + '.new', orders); return true; } catch { return false; } };
        const again = quit() ? null : setInterval(() => { if (quit()) clearInterval(again); }, 100);
        const timer = setTimeout(() => c.kill(), 8000);
        c.once('close', () => { clearInterval(again); clearTimeout(timer); fs.rm(dir, { recursive: true, force: true }, () => {}); });
        this.emit('windows');
    }
}
module.exports = { Blocker, BROWSERS, match, parts, cut, blockedWindows };
