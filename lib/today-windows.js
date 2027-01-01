// Everything about the Today feature that touches the screen: the little popup,
// the cover over blocked sites, and what the pages are allowed to ask for.
const { BrowserWindow, app: electron, clipboard, powerMonitor, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { Today, KEEPS } = require('./today');
const { Addon } = require('./addon');
const { Blocker, BROWSERS, cut, blockedWindows } = require('./blocker');

const UI = path.join(__dirname, '..', 'ui');
const PAGES = { popup: path.join(UI, 'popup.html'), cover: path.join(UI, 'cover.html') }, PARTY = path.join(UI, 'party.html');
const MAY_ASK = { popup: ['today', 'answer', 'finish', 'pauseTimer', 'closePopup', 'openToday', 'popupHeight', 'popupDrag', 'popupSmall'], cover: ['today', 'closeCard'] };
const WIDTH = { ask: 340, timer: 330, small: 92, up: 330 };
const DAY = 24 * 60 * 60 * 1000;
const EDGE = 14;
const TABS = 117, TITLE = 40;                   // left uncovered: tabs, address bar and bookmarks, or just the title bar
// Safe to close like you'd click the X. Anything else only gets minimized, since
// closing a game could lose progress.
const CLOSES = ['steam', 'discord', 'epic games'];
const QUIET_MS = 20 * 1000;                      // after "Back to work", more windows from that app go away without a message
const PAUSE_MS = 2000, MUTE_MS = 1000;
const CLOSE_MS = 2000, TUCK_MS = 2000;          // if closing doesn't work it minimizes, and if that doesn't either it covers

class TodayFeature {
    constructor({ memory, save, changed, log, show, main }) {
        this.putAside(memory);
        Object.assign(this, { save, changed, log, show, main, popup: null, covers: new Map(), tucked: new Map(), card: null, activeSince: Date.now() });
        this.brain = new Today({ memory });
        this.brain.on('save', save);
        this.brain.on('change', changed);
        this.blocker = new Blocker(process.env.HUB_WINDOWS ? { shell: 'node', args: [process.env.HUB_WINDOWS] } : {});       // the other one is for testing
        this.blocker.on('windows', () => this.checkWindows());
        this.blocker.on('note', log);
        this.blocker.on('problem', (e) => { console.error(e); if (!this.toldBlocker) { this.toldBlocker = true; this.log("Blocking isn't working right now. The timer still is."); } });
        // Websites are blocked by the add-on inside the browser. The cover is only for browsers without it.
        this.addon = new Addon({ folder: path.join(electron.getPath('userData'), 'browser-addon'), state: () => this.webState() });
        this.addon.on('change', () => { this.checkWindows(); changed(); });
        this.addon.on('problem', (e) => { console.error(e); if (!this.toldAddon) { this.toldAddon = true; log(`The browser add-on can't connect: ${e.message}`); } });
        this.calls = this.makeCalls();
    }
    get memory() { return this.brain.memory; }

    // 1.8 dropped the Obsidian, calendar and Claude parts. What they had saved, like notes
    // you typed on a task, goes in a file of its own once, minus the calendar link.
    putAside(memory) {
        const old = Object.fromEntries(Object.entries(memory).filter(([k]) => k !== 'ics' && !KEEPS.includes(k)));
        if (!Object.keys(old).length) return;
        try { fs.writeFileSync(path.join(electron.getPath('userData'), 'before-1.8.json'), JSON.stringify(old, null, 1), { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') console.error(e); }
    }

    start() {
        this.addon.start();
        this.fixSound();
        this.ticking = setInterval(() => this.tick(), 1000);
    }
    stop() {
        this.stopped = true;
        clearInterval(this.ticking);
        this.addon.stop();
        this.blocker.stop();
        for (const w of [this.popup, this.party, ...[...this.covers.values()].map((c) => c.window)]) if (w && !w.isDestroyed()) w.destroy();
        this.popup = null;
        this.covers.clear();
        this.closeCard();
    }

    webState() { const t = this.memory.timer, on = !!t && this.brain.running && this.memory.block; return { on, until: !t ? 0 : t.paused ? t.paused + DAY : t.ends, left: t && t.paused ? t.ends - t.paused : 0, task: t ? t.text : '', sites: this.brain.blocked.sites, shorts: this.brain.blocked.youtube }; }

    // Once a second: the timer, the blocker and the popup.
    tick() {
        if (this.stopped) return;
        this.addon.tell();
        const idle = powerMonitor.getSystemIdleTime(), now = Date.now(), b = this.brain;
        if (idle > 300 || now - (this.lastTick || now) > 60 * 1000) this.activeSince = now;         // away, or the PC was asleep
        this.lastTick = now;
        b.roll();
        if (b.running && this.memory.block) this.blocker.start(); else if (this.blocker.running && now > (this.holdBlocker || 0)) this.blocker.stop();
        if (b.running ? this.covers.size || [...this.tucked.values()].some((x) => !x.gone) : this.covers.size || this.card || this.tucked.size) this.checkWindows();
        const state = b.running ? 'timer' : b.timeUp ? 'up' : this.asking || '';
        if (state === 'up' && this.state !== 'up') this.changed();
        const here = { idle: powerMonitor.getSystemIdleState(60) === 'locked' ? 9999 : idle, activeFor: now - this.activeSince };
        if (!state && b.shouldAsk(here)) { b.asked(); this.ask(); }
        else if (state !== this.state) this.showPopup(state);
    }
    // Once a day: "what are you going to do today?" It stays until you close it.
    ask() { this.asking = 'ask'; this.showPopup('ask'); }
    showPopup(state) {
        this.state = state;
        this.drag = null;
        if (!state) { if (this.popup && !this.popup.isDestroyed()) this.popup.destroy(); this.popup = null; return; }
        if (!this.popup || this.popup.isDestroyed()) {
            this.popup = this.little({ width: WIDTH[state], height: 60 });
            this.popup.setAlwaysOnTop(true, 'screen-saver');
            this.popup.loadFile(PAGES.popup);
        } else this.refresh();
    }
    // ---- Where the little box goes ----
    // It remembers the corner of the box closest to a corner of the screen, so it grows away
    // from the edge: up when it's near the bottom, down when it's near the top.
    get spot() {
        const s = this.memory.spot, own = this.state !== 'ask' && s && Number.isFinite(s.x) && Number.isFinite(s.y);       // the daily question always shows in the usual corner
        if (own) { const d = screen.getDisplayNearestPoint({ x: Math.round(s.x + (s.right ? -9 : 9)), y: Math.round(s.y + (s.bottom ? -9 : 9)) }); return { ...s, area: d.workArea }; }
        const area = screen.getPrimaryDisplay().workArea;
        return { right: true, bottom: true, x: area.x + area.width - EDGE, y: area.y + area.height - EDGE, area };
    }
    // Always fully on a screen, even if the one you left it on is unplugged. What doesn't fit scrolls.
    place() {
        const w = this.popup;
        if (!w || w.isDestroyed() || this.drag || !this.tall) return;
        const { right, bottom, x, y, area } = this.spot, within = (v, from, size, all) => Math.round(Math.min(Math.max(v, from), from + all - size));
        const width = this.state === 'timer' && this.memory.small ? WIDTH.small : WIDTH[this.state] || WIDTH.ask, edge = within(y, area.y, 0, area.height), room = bottom ? edge - area.y : area.y + area.height - edge;
        const height = Math.round(Math.min(this.tall, Math.max(room, 44), area.height - 2 * EDGE));
        w.setBounds({ x: within(right ? x - width : x, area.x, width, area.width), y: within(bottom ? edge - height : edge, area.y, height, area.height), width, height });
        if (!w.isVisible()) w.showInactive();
    }
    // The window follows the mouse until you let go.
    dragPopup(what) {
        const w = this.popup;
        if (!w || w.isDestroyed() || !['timer', 'up'].includes(this.state)) return;
        const c = screen.getCursorScreenPoint(), b = w.getBounds();
        if (what === 'start') { this.drag = { x: c.x - b.x, y: c.y - b.y, width: b.width, height: b.height, bottom: this.spot.bottom }; return; }
        const d = this.drag;
        if (!d) return;
        if (what === 'move') { w.setBounds({ x: c.x - d.x, y: c.y - d.y, width: d.width, height: d.height }); return; }
        this.drag = null;
        // Goes by the bar with the time on it, not the menu that may be open above or below it.
        const bar = Math.min(44, d.height), top = d.bottom ? b.y + d.height - bar : b.y, area = screen.getDisplayNearestPoint(c).workArea;
        const right = b.x + d.width / 2 > area.x + area.width / 2, bottom = top + bar / 2 > area.y + area.height / 2;
        const left = Math.min(Math.max(b.x, area.x), area.x + area.width - d.width), up = Math.min(Math.max(top, area.y), area.y + area.height - bar);
        this.memory.spot = { right, bottom, x: right ? left + d.width : left, y: bottom ? up + bar : up };
        this.save();
        this.refresh();
        this.place();
    }
    // Confetti around the little box, for finishing from there. Clicks go right through it.
    celebrate(box) {
        if (this.party && !this.party.isDestroyed()) this.party.destroy();
        const area = screen.getDisplayMatching(box).workArea, width = Math.min(620, area.width), height = Math.min(640, area.height), mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const x = Math.round(Math.min(Math.max(mid.x - width / 2, area.x), area.x + area.width - width)), y = Math.round(Math.min(Math.max(mid.y - height * 0.8, area.y), area.y + area.height - height));
        const w = this.party = new BrowserWindow({ x, y, width, height, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Hub', webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
        w.setIgnoreMouseEvents(true);
        w.setAlwaysOnTop(true, 'screen-saver');
        w.once('ready-to-show', () => { if (!w.isDestroyed()) w.showInactive(); });
        w.loadFile(PARTY, { query: { x: String((mid.x - x) / width), y: String((mid.y - y) / height) } });
        setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 4500);
    }
    // focusable: false means it never steals what you're typing.
    little(size, focusable = false) {
        const w = new BrowserWindow({ ...size, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable, skipTaskbar: true, alwaysOnTop: true, title: 'Hub', backgroundColor: '#23395b',
            webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
        w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        w.webContents.on('will-navigate', (e) => e.preventDefault());
        return w;
    }

    // ---- Covering blocked sites and apps ----
    // Each blocked window gets its own cover, cut to the parts of it you can see,
    // so windows on top of it stay usable. Clicking somewhere else doesn't lift it.
    checkWindows() {
        const t = this.memory.timer, on = t && this.brain.running && this.memory.block;
        const found = on ? blockedWindows(this.blocker.windows, this.brain.blocked, this.myWindows()).filter((f) => f.app || !this.addon.covers(f.window.app)) : [], showing = new Set();
        for (const { id, name, app, window: w, tops } of found) {
            const top = Math.min(BROWSERS.test(w.app) ? TABS : TITLE, Math.round(w.height / 3));
            const box = process.platform === 'win32' ? screen.screenToDipRect(null, { x: w.x, y: w.y, width: w.width, height: w.height }) : { x: w.x, y: w.y, width: w.width, height: w.height };
            const scale = w.width / box.width, area = { x: box.x, y: box.y + top, width: box.width, height: box.height - top };
            const seen = cut({ x: 0, y: 0, width: area.width, height: area.height }, tops.map((o) => {
                const x = Math.floor((o.x - w.x) / scale), y = Math.floor((o.y - w.y) / scale) - top;
                return { x, y, width: Math.ceil((o.x + o.width - w.x) / scale) - x, height: Math.ceil((o.y + o.height - w.y) / scale) - top - y };
            }));
            if (!seen.length || (app && this.tuck(id, name))) continue;
            showing.add(id);
            let c = this.covers.get(id);
            if (!c || c.window.isDestroyed()) {
                c = { window: this.little({ width: 400, height: 300 }), last: '' };
                c.window.setAlwaysOnTop(true, 'floating');
                c.window.loadFile(PAGES.cover, { query: { name } });
                this.covers.set(id, c);
            }
            const last = JSON.stringify([area, seen, name]);
            if (last !== c.last) {
                c.name = name;
                c.last = last;
                c.window.setBounds(area);
                c.window.setShape(seen.length === 1 && seen[0].width === area.width && seen[0].height === area.height ? [] : seen);
                this.tell(c.window, name);
            }
            if (!c.window.isVisible()) c.window.showInactive();
            // Again every couple of seconds, in case it starts late or gets un-paused.
            if (!app && Date.now() - (c.paused || 0) > PAUSE_MS) { c.paused = Date.now(); this.blocker.order('pause', String(id)); }
        }
        this.quiet(on ? found.filter((f) => !f.app && showing.has(f.id)) : [], found);
        for (const [id, x] of this.tucked) if (!x.gone && !found.some((f) => f.id === id)) x.gone = true;
        if (!on) { this.closeCard(); this.tucked.clear(); this.dismissed = null; }
        for (const [id, c] of this.covers) if (!showing.has(id)) { if (!c.window.isDestroyed()) c.window.destroy(); this.covers.delete(id); }
    }
    // Some sites won't stay paused, so the whole browser is muted while a covered tab
    // shows. The exception is when you're using another window of that browser.
    quiet(covered, found) {
        const front = this.blocker.windows.find((w) => w.front), using = front && !found.some((f) => f.id === front.id) ? front.app : '';
        const mute = covered.filter((f) => f.window.app !== using), apps = [...new Set(mute.map((f) => f.window.app))].sort();
        if (JSON.stringify(apps) !== JSON.stringify(this.memory.muted || [])) {
            if ((this.memory.muted || []).some((a) => !apps.includes(a))) this.blocker.order('sound');
            this.memory.muted = apps;           // saved, so the sound can be fixed even after a crash
            this.save();
            this.mutedAt = 0;
        }
        if (mute.length && Date.now() - (this.mutedAt || 0) >= MUTE_MS) { this.mutedAt = Date.now(); for (const f of mute) this.blocker.order('mute', String(f.id)); }
    }
    // If the PC shut off while something was muted, Windows remembers the mute. This undoes it.
    fixSound() {
        const left = this.memory.muted || [];
        if (!left.length) return;
        this.blocker.start();
        for (const a of left) this.blocker.order('sound', a);
        this.memory.muted = [];
        this.save();
        this.holdBlocker = Date.now() + 8000;           // PowerShell takes a moment to start
    }

    // Closes or minimizes a blocked app and shows Hub's own window in its place.
    // Gives back false once it has run out of things to try.
    tuck(id, name) {
        const now = Date.now(), x = this.tucked.get(id);
        if (x && !x.gone) { 
            if (x.how === 'close' && now - x.since > CLOSE_MS) { x.how = 'tuck'; x.since = now; this.blocker.order('tuck', String(id)); }
            return x.how === 'close' || now - x.since <= TUCK_MS;
        }
        const how = CLOSES.includes(name.toLowerCase()) ? 'close' : 'tuck';
        this.tucked.set(id, { name, how, since: now, gone: false });
        this.blocker.order(how, String(id));
        const said = this.dismissed && this.dismissed.name === name && now - this.dismissed.time < QUIET_MS;
        if (said) this.dismissed.time = now;            // Steam and others open several windows, one after another
        else if (now - this.memory.timer.started > 3000) this.showCard(name);        // things that were already open go away quietly
        return true;
    }
    showCard(name) {
        if (this.card && !this.card.window.isDestroyed()) { this.card.name = name; this.tell(this.card.window, name); this.card.window.show(); return; }
        const w = this.little({ width: 460, height: 380 }, true);
        this.card = { window: w, name };
        w.setAlwaysOnTop(true, 'floating');
        w.once('ready-to-show', () => { if (!w.isDestroyed()) w.show(); });
        w.loadFile(PAGES.cover, { query: { name, card: '1' } });
    }
    closeCard() { if (this.card && !this.card.window.isDestroyed()) this.card.window.destroy(); this.card = null; }
    myWindows() {
        return [this.popup, this.party, this.card && this.card.window, ...[...this.covers.values()].map((c) => c.window)].filter((w) => w && !w.isDestroyed()).map((w) => { const h = w.getNativeWindowHandle(); return h.length >= 8 ? Number(h.readBigUInt64LE()) : h.readUInt32LE(); });
    }
    tell(w, name = '') { if (w && !w.isDestroyed()) w.webContents.send('status', { today: { ...this.view(), blocked: name } }); }
    refresh() {
        this.tell(this.popup);
        for (const c of [this.card, ...this.covers.values()]) if (c) this.tell(c.window, c.name);
    }
    view() { return { ...this.brain.view(), popup: this.state || '', small: !!this.memory.small, below: !this.spot.bottom, addon: this.addon.browsers }; }
    mayAsk(from, name) { return Object.keys(PAGES).some((p) => from === pathToFileURL(PAGES[p]).href && MAY_ASK[p].includes(name)); }

    makeCalls() {
        const b = this.brain, m = b.memory;
        const names = (list) => [...new Set(String(list).split(/[\n,]/).map((s) => s.trim()).filter(Boolean))].slice(0, 100).map((s) => s.slice(0, 60));
        return {
            today: () => ({ today: this.view() }),
            setSlot: ({ n, text, minutes, youtube } = {}) => { if (String(text || '').trim()) this.asking = ''; return b.setSlot(Number(n), { text, minutes, youtube }); },        // writing something answers the question, so it goes away
            addSlot: () => b.add(),
            removeSlot: (n) => b.remove(Number(n)),
            // Sends what's typed along, so starting right after typing can't miss the last letters.
            startSlot: ({ n, text, minutes } = {}) => {
                const r = b.setSlot(Number(n), { text, minutes }), go = r.error ? r : b.start(Number(n));
                if (!go.error) { this.asking = ''; this.tick(); }
                return go;
            },
            pauseTimer: (on) => { const r = b.pause(!!on); this.tick(); return r; },
            // The pages ask "are you sure" before they send 'stop'.
            answer: (what) => { const r = b.answer(what); this.tick(); return r; },
            finish: () => { const box = m.timer && this.popup && !this.popup.isDestroyed() ? this.popup.getBounds() : null, r = b.answer('done'); this.tick(); if (box && !r.error) this.celebrate(box); return r; },
            progress: () => b.history(),
            tryAsking: () => { if (m.timer) return { error: 'The timer is showing there right now.' }; this.ask(); return {}; },
            closePopup: () => { this.asking = ''; this.showPopup(''); return {}; },
            openToday: () => { this.asking = ''; this.show('today'); this.tick(); return {}; },
            closeCard: () => { if (this.card) this.dismissed = { name: this.card.name, time: Date.now() }; this.closeCard(); return {}; },
            copyAddonFolder: () => { clipboard.writeText(this.addon.folder); return {}; },
            copyAddress: () => { clipboard.writeText('opera://extensions'); return {}; },
            popupHeight: (h) => {
                const wanted = Math.round(Number(h));
                if (!(wanted >= 20 && wanted <= 20000)) return {};
                this.tall = wanted;
                this.place();
                return {};
            },
            popupDrag: (what) => { this.dragPopup(what); return {}; },
            // Just the time. It stays that way for the next timer too, until you click it.
            popupSmall: (on) => { m.small = !!on; this.save(); this.refresh(); return {}; },
            todaySetting: ({ name, value } = {}) => {
                if (m.timer && ['block', 'sites', 'apps'].includes(name)) { b.changed(); return { error: "That's locked until your timer is over." }; }
                if (['block', 'greet'].includes(name)) m[name] = !!value;
                else if (['sites', 'apps'].includes(name)) m[name] = names(value);
                else return { error: 'Not a setting.' };
                b.changed();
                return {};
            },
        };
    }
}
module.exports = { TodayFeature };
