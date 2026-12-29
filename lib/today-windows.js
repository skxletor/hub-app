// Everything about the Today feature that touches the screen: the little popup,
// the cover over blocked sites, and what the pages are allowed to ask for.
const { BrowserWindow, app: electron, clipboard, dialog, powerMonitor, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { Today } = require('./today');
const todo = require('./todo');
const calendar = require('./calendar');
const claude = require('./claude');
const { Addon } = require('./addon');
const { Blocker, BROWSERS, cut, blockedWindows } = require('./blocker');

const UI = path.join(__dirname, '..', 'ui');
const PAGES = { popup: path.join(UI, 'popup.html'), cover: path.join(UI, 'cover.html'), task: path.join(UI, 'task.html') };
const MAY_ASK = { popup: ['today', 'startTask', 'answer', 'pauseTimer', 'closePopup', 'openToday', 'popupHeight', 'takeIdea', 'openTask'], task: ['taskPage', 'breakDown', 'writeNotes', 'tickStep', 'startTask', 'pauseTimer', 'finishTask', 'copyPrompt', 'setKind', 'addTask'], cover: ['today', 'closeCard'] };
const WIDTH = { ask: 330, timer: 310, morning: 390 };
const WIN_MS = 6000;
const EDGE = 14;
const TABS = 117, TITLE = 40;                   // left uncovered: tabs, address bar and bookmarks, or just the title bar
// Safe to close like you'd click the X. Anything else only gets minimized, since
// closing a game could lose progress.
const CLOSES = ['steam', 'discord', 'epic games'];
const QUIET_MS = 20 * 1000;                      // after "Back to work", more windows from that app go away without a message
const PAUSE_MS = 2000, MUTE_MS = 1000;
const CLOSE_MS = 2000, TUCK_MS = 2000;          // if closing doesn't work it minimizes, and if that doesn't either it covers
const STAYS_MS = 25 * 1000;
const CALENDAR_MS = 15 * 60 * 1000;

class TodayFeature {
    constructor({ memory, save, changed, hide, reveal, log, show, main }) {
        Object.assign(this, { save, changed, hide, reveal, log, show, main, popup: null, covers: new Map(), pages: new Map(), tucked: new Map(), card: null, activeSince: Date.now() });
        this.brain = new Today({ memory, claude });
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

    async start() {
        this.addon.start();
        this.fixSound();
        await this.brain.readNote();
        this.watchNote();
        this.readCalendar();
        this.timers = [setInterval(() => this.tick(), 1000), setInterval(() => this.readCalendar(), CALENDAR_MS), setInterval(() => this.brain.readNote(), 60 * 1000)];
    }
    stop() {
        this.stopped = true;
        for (const t of this.timers || []) clearInterval(t);
        if (this.watcher) this.watcher.close();
        this.addon.stop();
        this.blocker.stop();
        for (const w of [this.popup, ...[...this.covers.values()].map((c) => c.window)]) if (w && !w.isDestroyed()) w.destroy();
        for (const w of this.pages.values()) if (!w.isDestroyed()) w.destroy();
        this.pages.clear();
        this.popup = null;
        this.covers.clear();
        this.closeCard();
    }

    // Obsidian saves as you type, so wait for a pause. The folder is watched
    // because some editors swap the whole file when they save.
    watchNote() {
        if (this.watcher) { this.watcher.close(); this.watcher = null; }
        if (!this.memory.note) return;
        const name = path.basename(this.memory.note);
        try {
            this.watcher = fs.watch(path.dirname(this.memory.note), (_, f) => { if (f && f !== name) return; clearTimeout(this.noteSoon); this.noteSoon = setTimeout(() => this.brain.readNote(), 1500); });
            this.watcher.on('error', () => {});
        } catch { /* it's still read every minute */ }
    }
    async readCalendar() {
        const link = this.reveal(this.memory.ics);
        if (!link) { if (this.memory.ics) this.brain.calendarProblem = 'keys'; return; }
        try { this.brain.setEvents(this.sort(await calendar.download(link))); }
        catch (e) { console.error(e.message); this.brain.calendarProblem = 'offline'; this.changed(); }
    }
    sort(text) { const now = Date.now(); return calendar.events(text, new Date(now - calendar.DAY), new Date(now + 16 * calendar.DAY)); }

    webState() { const t = this.memory.timer, on = !!t && this.brain.running && this.memory.block; return { on, until: !t ? 0 : t.paused ? t.paused + calendar.DAY : t.ends, left: t && t.paused ? t.ends - t.paused : 0, task: t ? this.brain.view().timer.short : '', sites: this.memory.sites }; }

    // Once a second: the timer, the blocker and the popup.
    tick() {
        if (this.stopped) return;
        this.addon.tell();
        const idle = powerMonitor.getSystemIdleTime(), now = Date.now(), b = this.brain;
        if (idle > 300 || now - (this.lastTick || now) > 60 * 1000) this.activeSince = now;         // away, or the PC was asleep
        this.lastTick = now;
        const name = b.dayName();
        if (this.day !== name) { this.day = name; if (this.memory.note && !b.noteProblem) { b.plan(); this.changed(); } }
        if (b.running && this.memory.block) this.blocker.start(); else if (this.blocker.running && now > (this.holdBlocker || 0)) this.blocker.stop();
        if (b.running ? this.covers.size || [...this.tucked.values()].some((x) => !x.gone) : this.covers.size || this.card || this.tucked.size) this.checkWindows();
        const state = b.running ? 'timer' : b.timeUp ? 'up' : this.asking || '';
        if (state === 'up' && this.state !== 'up') this.changed();
        const here = { idle: powerMonitor.getSystemIdleState(60) === 'locked' ? 9999 : idle, activeFor: now - this.activeSince };
        if (!state && b.shouldGreet(here)) { b.greeted(); this.ask('morning'); }
        else if (!state && b.shouldPopUp({ idle, activeFor: now - this.activeSince }) && !this.mainInFront()) this.ask();
        else if (state !== this.state) this.showPopup(state);
    }
    mainInFront() { const w = this.main(); return !!w && !w.isDestroyed() && w.isFocused(); }
    // 'ask' offers the next task, 'morning' is the day's list, 'win' is what you just earned.
    ask(what = 'ask') {
        if (what === 'ask') this.brain.poppedUp();
        this.asking = what;
        clearTimeout(this.goAway);
        // The morning one stays until you deal with it.
        if (what !== 'morning') this.goAway = setTimeout(() => { this.asking = false; if (!this.memory.timer) this.showPopup(''); }, what === 'win' ? WIN_MS : STAYS_MS);
        this.showPopup(what);
    }
    showPopup(state) {
        this.state = state;
        if (!state) { if (this.popup && !this.popup.isDestroyed()) this.popup.destroy(); this.popup = null; return; }
        if (!this.popup || this.popup.isDestroyed()) {
            this.popup = this.little({ width: WIDTH.ask, height: 60 });
            this.popup.setAlwaysOnTop(true, 'screen-saver');
            this.popup.loadFile(PAGES.popup);
        } else this.refresh();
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
        const found = on ? blockedWindows(this.blocker.windows, this.memory, this.myWindows()).filter((f) => f.app || !this.addon.covers(f.window.app)) : [], showing = new Set();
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
    // Each task gets one window of its own, which you can move and resize like any other.
    openTask(key) {
        const old = this.pages.get(key);
        if (old && !old.isDestroyed()) { if (old.isMinimized()) old.restore(); old.show(); return {}; }
        if (!this.brain.page(key)) return { error: 'That task is gone from your list.' };
        const n = this.pages.size % 6, area = screen.getPrimaryDisplay().workArea;
        const w = new BrowserWindow({ width: 620, height: Math.min(780, area.height - 40), x: area.x + Math.round((area.width - 620) / 2) + n * 28, y: area.y + 20 + n * 28, minWidth: 420, minHeight: 400, show: false, title: 'Hub', icon: path.join(UI, 'icon.png'), backgroundColor: '#FCFCFC', autoHideMenuBar: true,
            webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
        w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        w.webContents.on('will-navigate', (e) => e.preventDefault());
        w.once('ready-to-show', () => w.show());
        w.on('closed', () => this.pages.delete(key));
        w.loadFile(PAGES.task, { query: { key } });
        this.pages.set(key, w);
        this.brain.breakDown(key);
        return {};
    }
    celebrate() { if (this.brain.won) { this.ask('win'); setTimeout(() => { this.brain.won = null; }, WIN_MS); } }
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
        return [this.popup, this.card && this.card.window, ...[...this.covers.values()].map((c) => c.window)].filter((w) => w && !w.isDestroyed()).map((w) => { const h = w.getNativeWindowHandle(); return h.length >= 8 ? Number(h.readBigUInt64LE()) : h.readUInt32LE(); });
    }
    tell(w, name = '') { if (w && !w.isDestroyed()) w.webContents.send('status', { today: { ...this.view(), blocked: name } }); }
    refresh() {
        this.tell(this.popup);
        for (const w of this.pages.values()) if (!w.isDestroyed()) w.webContents.send('status', {});
        for (const c of [this.card, ...this.covers.values()]) if (c) this.tell(c.window, c.name);
    }
    view() { return { ...this.brain.view(), popup: this.state || '', addon: this.addon.browsers }; }
    mayAsk(from, name) { return Object.keys(PAGES).some((p) => from === pathToFileURL(PAGES[p]).href && MAY_ASK[p].includes(name)); }

    makeCalls() {
        const b = this.brain, m = b.memory, number = (v, low, high) => { const n = Number(v); return n >= low && n <= high ? n : null; };
        const names = (list) => [...new Set(String(list).split(/[\n,]/).map((s) => s.trim()).filter(Boolean))].slice(0, 100).map((s) => s.slice(0, 60));
        return {
            today: () => ({ today: this.view() }),
            pickNote: async () => {
                const r = await dialog.showOpenDialog(this.main(), { title: 'Pick your todo note', defaultPath: m.note || undefined, filters: [{ name: 'Obsidian notes', extensions: ['md'] }], properties: ['openFile', 'showHiddenFiles'] });
                if (r.canceled) return {};
                const file = r.filePaths[0];
                let list;
                try {
                    if ((await fs.promises.stat(file)).size > 2e6) return { error: 'That note is too big to be a todo list.' };
                    list = await todo.load(file);
                } catch { return { error: "Couldn't open that note." }; }
                if (!list.tasks.length) return { error: "That note doesn't have any bullet points in it, so there's nothing to pick from." };
                if (m.note !== file) { m.day = null; m.skip = []; }
                m.note = file;
                await b.readNote();
                this.watchNote();
                this.save();
                return {};
            },
            setCalendar: async (link) => {
                const url = calendar.address(link);
                if (!url) return { error: "That doesn't look like a calendar link. It should start with https:// and end in .ics." };
                let found;
                try { found = this.sort(await calendar.download(url)); } catch (e) { console.error(e.message); return { error: e.friendly || "Couldn't open that calendar. Check the link and your internet." }; }
                m.ics = this.hide(url);
                if (m.day && !m.timer && !m.day.picks.some((p) => p.state)) m.day = null;       // pick again, now that it knows your deadlines
                b.setEvents(found);
                this.save();
                return {};
            },
            removeCalendar: () => { m.ics = ''; b.setEvents([]); b.changed(); return {}; },
            openTask: (key) => this.openTask(String(key)),
            taskPage: (key) => b.page(String(key)),
            breakDown: (key) => b.breakDown(String(key), true),
            writeNotes: ({ key, text } = {}) => b.writeNotes(String(key), text),
            tickStep: ({ key, n, on } = {}) => b.tickStep(String(key), Number(n), on),
            copyPrompt: (text) => { clipboard.writeText(String(text).slice(0, 5000)); shell.openExternal('https://claude.ai/new'); return {}; },
            startTask: ({ key, minutes, step } = {}) => { this.asking = false; const r = b.start(String(key), minutes, step ? String(step).slice(0, 200) : ''); if (!r.error) this.tick(); return r; },
            pauseTimer: (on) => { const r = b.pause(!!on); this.tick(); return r; },
            answer: async (what) => {
                if (what === 'stop' && m.timer && b.running) {
                    const r = await dialog.showMessageBox(this.main(), { type: 'question', buttons: ['Keep going', 'End it'], defaultId: 0, cancelId: 0, noLink: true, message: 'Are you sure you want to end this timer?', detail: "None of this timer's minutes will count. If you just need a break, pause it instead." });
                    if (r.response !== 1) return {};
                }
                const r = await b.answer(what); this.celebrate(); this.tick(); return r;
            },
            finishTask: async (key) => { if (!m.timer || m.timer.key !== key) return b.finish(String(key)); const r = await b.answer('done', true); this.celebrate(); return r; },
            takeIdea: (text) => b.takeIdea(String(text)),
            dropIdea: (text) => b.dropIdea(String(text)),
            moreIdeas: async () => { await b.think(true); return b.ideas().length ? {} : { error: "Claude didn't come up with anything new." }; },
            setKind: ({ key, kind } = {}) => (['important', 'task', 'note'].includes(kind) ? b.setKind(String(key), kind) : {}),
            progress: () => b.history(),
            tryGreeting: () => { if (m.timer) return { error: 'The timer is showing there right now.' }; this.ask('morning'); return {}; },
            undoTask: (key) => b.undo(String(key)),
            swapTask: (key) => b.swap(String(key)),
            addTask: (key) => b.add(String(key)),
            skipSection: ({ section, on }) => { b.skip(String(section), !!on); return {}; },
            closePopup: () => { if (this.asking === 'ask') b.closedPopUp(); this.asking = false; this.showPopup(''); return {}; },
            openToday: () => { this.asking = false; this.show('today'); this.tick(); return {}; },
            closeCard: () => { if (this.card) this.dismissed = { name: this.card.name, time: Date.now() }; this.closeCard(); return {}; },
            copyAddonFolder: () => { clipboard.writeText(this.addon.folder); return {}; },
            copyAddress: () => { clipboard.writeText('opera://extensions'); return {}; },
            tryPopup: () => { if (!b.waiting().length) return { error: "There's nothing left to do today, so it has nothing to say." }; if (m.timer) return { error: 'The timer is showing there right now.' }; this.ask(); return {}; },
                        popupHeight: (h) => {
                const w = this.popup, height = Math.round(number(h, 20, 700) || 0);
                if (!w || w.isDestroyed() || !height) return {};
                const area = screen.getPrimaryDisplay().workArea, width = WIDTH[this.state] || WIDTH.ask;
                w.setBounds({ x: area.x + area.width - width - EDGE, y: area.y + area.height - height - EDGE, width, height });
                if (!w.isVisible()) w.showInactive();
                return {};
            },
            todaySetting: ({ name, value } = {}) => {
                if (m.timer && ['block', 'sites', 'apps'].includes(name)) { b.changed(); return { error: "That's locked until your timer is over." }; }
                if (name === 'perDay') { const n = number(value, 1, 10); if (!n) return { error: 'Pick 1 to 10.' }; b.setPerDay(Math.round(n)); return {}; }
                if (name === 'goal') { const n = number(value, 10, 960); if (!n) return { error: 'Pick 10 to 960 minutes.' }; m.goal = Math.round(n); }
                else if (['popups', 'claude', 'block', 'greet', 'suggest'].includes(name)) m[name] = !!value;
                else if (name === 'every') { const n = number(value, 15, 480); if (!n) return { error: 'Pick 15 to 480 minutes.' }; m.every = Math.round(n); }
                else if (['sites', 'apps'].includes(name)) m[name] = names(value);
                else return { error: 'Not a setting.' };
                b.changed();
                if (['claude', 'suggest'].includes(name) && value) { b.askClaude(true); b.think(); }
                return {};
            },
        };
    }
}
module.exports = { TodayFeature };
