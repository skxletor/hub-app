// Hub's side of the browser add-on. It answers only on this PC (127.0.0.1), only to
// that one add-on, and only says what's blocked and until when.
const { EventEmitter } = require('events');
const { WebSocketServer } = require('ws');
const fs = require('fs');
const path = require('path');

const PORT = 47615;
const FROM = path.join(__dirname, '..', 'addon'), UI = path.join(__dirname, '..', 'ui');
const ID = 'iabkidkepiiiagbjjldmaeddmbicdlcl';
const WEB = { youtube: ['youtube.com', 'youtu.be'], x: ['x.com', 'twitter.com'], twitter: ['x.com', 'twitter.com'], twitch: ['twitch.tv'], 'disney+': ['disneyplus.com'], discord: ['discord.com', 'discord.gg'], reddit: ['reddit.com', 'redd.it'], 'prime video': ['primevideo.com'], max: ['max.com', 'hbomax.com'] };
// "Instagram" -> instagram.com. An address like "chess.com" works as it is.
const domains = (name) => {
    const n = name.toLowerCase().trim();
    if (WEB[n]) return WEB[n];
    const bare = n.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
    return [/^[a-z0-9.-]+\.[a-z]{2,}$/.test(bare) ? bare : `${n.replace(/[^a-z0-9-]/g, '')}.com`];
};
// Which program it's running in, by what the browser calls itself.
const browserOf = (agent = '') => /OPR\//.test(agent) ? ['Opera', ['opera', 'opera_gx']] : /Edg\//.test(agent) ? ['Edge', ['msedge']] : ['Chrome', ['chrome', 'chromium', 'brave', 'vivaldi', 'arc']];

class Addon extends EventEmitter {
    // state() gives back { on, until, task, sites, allowed }
    constructor({ folder, state, port = PORT }) { super(); Object.assign(this, { folder, state, port, open: new Map(), last: '' }); this.version = JSON.parse(fs.readFileSync(path.join(FROM, 'manifest.json'), 'utf8')).version; }
    start() {
        // One copy that never moves, since the browser remembers the folder. Hub's own folder changes with every update.
        try {
            fs.mkdirSync(this.folder, { recursive: true });
            for (const [dir, names] of [[FROM, fs.readdirSync(FROM)], [path.join(UI, 'fonts'), fs.readdirSync(path.join(UI, 'fonts'))], [UI, ['icon.png']]]) for (const n of names) fs.writeFileSync(path.join(this.folder, n), fs.readFileSync(path.join(dir, n)));
        } catch (e) { this.emit('problem', e); }
        this.server = new WebSocketServer({ host: '127.0.0.1', port: this.port, maxPayload: 4096, verifyClient: ({ origin }) => origin === `chrome-extension://${ID}` });
        this.server.on('error', (e) => { this.emit('problem', e); this.stop(); this.again = setTimeout(() => this.start(), 30000); });
        this.server.on('connection', (ws, q) => {
            this.open.set(ws, browserOf(q.headers['user-agent']));
            ws.on('error', () => {});
            ws.on('close', () => { this.open.delete(ws); this.emit('change'); });
            ws.on('message', (d) => { try { const m = JSON.parse(d); if (typeof m.letIn === 'string') this.emit('let-in', m.letIn); } catch { /* not ours */ } });
            ws.send(this.text());
            this.emit('change');
        });
        this.ping = setInterval(() => { for (const ws of this.open.keys()) ws.send('{}'); }, 20000);      // keeps the browser from putting it to sleep
    }
    stop() { clearTimeout(this.again); clearInterval(this.ping); for (const ws of this.open.keys()) ws.terminate(); this.open.clear(); if (this.server) this.server.close(); this.server = null; }
    text() { const s = this.state(); return JSON.stringify({ version: this.version, ...s, sites: s.sites.map((name) => ({ name, domains: domains(name) })) }); }
    tell() { const t = this.text(); if (t === this.last) return; this.last = t; for (const ws of this.open.keys()) ws.send(t); }
    covers(app) { return [...this.open.values()].some(([, apps]) => apps.includes(app.toLowerCase())); }
    get browsers() { return [...new Set([...this.open.values()].map(([name]) => name))]; }
}
module.exports = { Addon, domains, browserOf, ID };
