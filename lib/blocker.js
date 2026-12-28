// Watches which window is in front while a timer runs, and says when it's one of
// the blocked ones. It looks only at the app's name, the window's title and where
// it is, and none of that is saved or sent anywhere.
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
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
function match({ app, title }, { sites, apps }, allowed = []) {
    const open = (n) => !allowed.includes(n);
    if (BROWSERS.test(app)) {
        const p = parts(title), first = p[0] || '', last = p[p.length - 1] || '';
        if (/^(Google Search|Search|Bing)$/i.test(last)) return '';
        return sites.filter(open).find((s) => {
            if (s.length < 3) return p.length > 1 ? last.toLowerCase() === s.toLowerCase() : false;
            if (/ music$/i.test(last) && !/ music$/i.test(s)) return false;           // YouTube Music is fine while working
            const name = new RegExp(`^${escape(s)}(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])${escape(s)}$`, 'iu');
            return name.test(first) || name.test(last) || (/^reddit$/i.test(s) && /^r\/\w+$/.test(last));
        }) || '';
    }
    const name = squash(app), t = squash(title);
    return apps.filter(open).find((a) => { const n = squash(a); return n.length > 2 && (name.includes(n) || t.startsWith(n)) && !/^(obsidian|code|explorer|sldworks)$/.test(name); }) || '';
}

class Blocker extends EventEmitter {
    constructor({ shell = 'powershell.exe', args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'front-window.ps1')] } = {}) { super(); Object.assign(this, { shell, args, front: null }); }
    get running() { return !!this.child; }
    start() {
        if (this.child) return;
        const child = this.child = spawn(this.shell, [...this.args, String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let text = '', errors = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (d) => {
            text += d;
            const lines = text.split('\n');
            text = lines.pop();
            for (const l of lines) { try { this.front = JSON.parse(l); this.emit('front', this.front); } catch { /* half a line */ } }
        });
        child.stderr.on('data', (d) => { errors = (errors + d).slice(-1000); });
        const ended = (e) => { if (this.child !== child) return; this.child = null; this.front = null; this.emit('front', null); this.emit('problem', e || new Error(errors || 'The window watcher stopped')); };
        child.on('error', ended);
        child.on('close', () => ended());
    }
    stop() { const c = this.child; this.child = null; this.front = null; if (c) { c.kill(); this.emit('front', null); } }
}
module.exports = { Blocker, match, parts };
