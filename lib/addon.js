// Hub's side of the browser add-on. It answers only on this PC (127.0.0.1), only to
// that one add-on, and only says what's blocked and until when. It also hands out the
// "can wait" page, so its address is hub.localhost/youtube and not a row of random letters.
const { EventEmitter } = require('events');
const { WebSocketServer } = require('ws');
const fs = require('fs');
const http = require('http');
const path = require('path');

const PORT = 47615;
const NAME = 'hub.localhost';                   // browsers always point *.localhost at this PC
const KINDS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf', '.png': 'image/png' };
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
    // state() gives back { on, until, task, sites, shorts }. shorts: YouTube is allowed right now, but its Shorts aren't.
    constructor({ folder, state, port = PORT, short = 80 }) { super(); Object.assign(this, { folder, state, port, short, page: '', open: new Map(), last: '' }); this.version = JSON.parse(fs.readFileSync(path.join(FROM, 'manifest.json'), 'utf8')).version; }
    start() {
        // One copy that never moves, since the browser remembers the folder. Hub's own folder changes with every update.
        try {
            fs.mkdirSync(this.folder, { recursive: true });
            for (const [dir, names] of [[FROM, fs.readdirSync(FROM)], [path.join(UI, 'fonts'), fs.readdirSync(path.join(UI, 'fonts'))], [UI, ['icon.png']]]) for (const n of names) fs.writeFileSync(path.join(this.folder, n), fs.readFileSync(path.join(dir, n)));
        } catch (e) { this.emit('problem', e); }
        this.web = http.createServer((q, r) => this.serve(q, r));
        this.web.on('error', (e) => this.server && this.server.emit('error', e));
        this.web.listen(this.port, '127.0.0.1', () => { this.page = `http://${NAME}:${this.port}`; this.tell(); });
        // Port 80 is the one addresses don't have to mention. If something else has it, the longer address works too.
        this.plain = http.createServer((q, r) => this.serve(q, r));
        this.plain.on('error', () => {});
        this.plain.listen(this.short, '127.0.0.1', () => { this.plainOn = true; this.page = this.short === 80 ? `http://${NAME}` : `http://${NAME}:${this.short}`; this.tell(); });
        this.server = new WebSocketServer({ server: this.web, maxPayload: 4096, verifyClient: ({ origin }) => origin === `chrome-extension://${ID}` });
        this.server.on('error', (e) => { this.emit('problem', e); this.stop(); this.again = setTimeout(() => this.start(), 30000); });
        this.server.on('connection', (ws, q) => {
            this.open.set(ws, browserOf(q.headers['user-agent']));
            ws.on('error', () => {});
            ws.on('close', () => { this.open.delete(ws); this.emit('change'); });
            ws.send(this.text());
            this.emit('change');
        });
        this.ping = setInterval(() => { for (const ws of this.open.keys()) ws.send('{}'); }, 20000);      // keeps the browser from putting it to sleep
    }
    stop() { clearTimeout(this.again); clearInterval(this.ping); for (const ws of this.open.keys()) ws.terminate(); this.open.clear(); for (const s of [this.server, this.web, this.plain]) if (s) { try { s.close(); if (s.closeAllConnections) s.closeAllConnections(); } catch { /* wasn't open */ } } this.server = this.web = this.plain = null; this.page = ''; }
    // The page and its files. Other websites can't read any of it: the name has to match,
    // and what's going on is only given to Hub's own page.
    serve(q, r) {
        const end = (code, body = '', more = {}) => { r.writeHead(code, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', ...more }); r.end(body); };
        if (!new RegExp(`^${NAME.replace('.', '\\.')}(:\\d+)?$`, 'i').test(q.headers.host || '')) return end(403);
        const where = q.url.split(/[?#]/)[0], own = q.headers['sec-fetch-site'] === 'same-origin';
        if (where === '/state') { if (!own) return end(403); const { page, ...s } = JSON.parse(this.text()); return end(200, JSON.stringify(s), { 'Content-Type': 'application/json' }); }
        if (where === '/back') { if (!own || q.method !== 'POST') return end(403); for (const ws of this.open.keys()) ws.send(JSON.stringify({ close: true })); return end(204); }
        if (q.method !== 'GET') return end(405);
        const file = /^\/(blocked\.(js|css)|icon\.png|[\w-]+\.ttf)$/.test(where) ? where.slice(1) : /^\/[a-z0-9.+-]{0,60}$/.test(where) && !/\.(js|css|ttf|ico|map)$/.test(where) ? 'blocked.html' : '';
        if (!file) return end(404);
        fs.readFile(path.join(this.folder, file), (e, d) => (e ? end(404) : end(200, d, { 'Content-Type': KINDS[path.extname(file)], 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" })));
    }
    text() {
        const { shorts, ...s } = this.state(), sites = s.sites.map((name) => ({ name, domains: domains(name) }));
        if (shorts) sites.push({ name: 'YouTube Shorts', domains: [], paths: [['youtube.com', '/shorts']] });
        return JSON.stringify({ version: this.version, page: this.page, ...s, allowed: [], sites });
    }
    tell() { const t = this.text(); if (t === this.last) return; this.last = t; for (const ws of this.open.keys()) ws.send(t); }
    covers(app) { return [...this.open.values()].some(([, apps]) => apps.includes(app.toLowerCase())); }
    get browsers() { return [...new Set([...this.open.values()].map(([name]) => name))]; }
}
module.exports = { Addon, domains, browserOf, ID };
