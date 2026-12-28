// The brains of the Today page: picks a few tasks a day from the todo note and
// the calendar, runs the timer, and decides when it's okay to pop up.
// It knows nothing about windows, so the look can change without touching this.
const { EventEmitter } = require('events');
const todo = require('./todo');
const calendar = require('./calendar');

const MIN = 60 * 1000, DAY = calendar.DAY;
const LENGTH = 25;                              // minutes, when Claude hasn't said
const NEW_DAY = 4;                              // 1am still counts as tonight
const LOOK_AHEAD = 14;
const SIZE_FOR = 7 * DAY;                       // how long one of Claude's answers is good for
const QUIET_AFTER = 3;                          // closed this many times, it leaves you alone until tomorrow
const DEFAULTS = {
    note: '', ics: '', perDay: 3, popups: true, every: 60, from: 9, to: 22, claude: true, block: true, skip: [],
    sites: ['YouTube', 'Instagram', 'TikTok', 'Reddit', 'X', 'Netflix', 'Twitch', 'Hulu', 'Disney+', 'Discord', 'LinkedIn'],
    apps: ['Steam', 'Discord', 'Epic Games', 'RobloxPlayer', 'Minecraft', 'Rocket League', 'Apex Legends', 'Stardew Valley'],
    day: null, timer: null, past: [], sizes: {}, touched: {},
};
const SMALL = new Set('the and for with from into your you all get work make new some stuff thing out how use'.split(' '));
const words = (t) => [...new Set((t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 2 && !SMALL.has(w)).map((w) => w.replace(/(.{3})s$/, '$1')))];
function alike(a, b) {
    const x = words(a), y = words(b), least = Math.min(x.length, y.length);
    const same = x.filter((w) => y.includes(w)).length;
    return least ? (same >= Math.min(2, least) ? same / least : 0) : 0;
}

class Today extends EventEmitter {
    // memory is the saved settings object. now() can be swapped for testing.
    constructor({ memory, claude, now = Date.now }) {
        super();
        Object.assign(this, { memory, claude, now, list: { sections: [], tasks: [] }, events: [], noteProblem: '', calendarProblem: '', claudeState: '', lastPopup: 0, asking: false });
        if (memory.sites && !memory.lists) memory.sites = [...new Set([...memory.sites, 'LinkedIn'])];      // new in 1.3.1, for lists saved before it
        memory.lists = 1;
        for (const [k, v] of Object.entries(DEFAULTS)) if (memory[k] === undefined) memory[k] = structuredClone(v);
    }
    changed(save = true) { if (save) this.emit('save'); this.emit('change'); }

    dayStart(t = this.now()) { const d = new Date(t - NEW_DAY * 60 * MIN); d.setHours(0, 0, 0, 0); return +d; }
    dayName(t = this.now()) { const d = new Date(this.dayStart(t)); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }

    // ---- What there is to do ----
    async readNote() {
        if (!this.memory.note) return;
        try { this.list = await todo.load(this.memory.note); this.noteProblem = ''; }
        catch (e) { this.noteProblem = e.code === 'ENOENT' ? 'gone' : 'busy'; }
        if (!this.noteProblem) this.plan();
        this.changed(false);
    }
    setEvents(list) { this.events = list; this.calendarProblem = ''; if (this.memory.note && !this.noteProblem) this.plan(); this.changed(false); }

    // Deadlines on the calendar in the next two weeks. All-day ones are due by the end of that day.
    deadlines() {
        const from = this.dayStart(), to = from + (LOOK_AHEAD + 1) * DAY;
        return this.events.filter((e) => calendar.isDeadline(e) && e.end > from && e.start < to);
    }
    daysAway(t) { return Math.round((new Date(t).setHours(0, 0, 0, 0) - this.dayStart()) / DAY); }

    all() {
        const deadlines = this.deadlines(), used = new Set();
        const tasks = this.list.tasks.filter((t) => !t.done).map((t) => {
            const best = deadlines.map((e) => [alike(t.text, e.title), e]).filter(([n]) => n >= 0.6).sort((a, b) => b[0] - a[0] || a[1].start - b[1].start)[0];
            if (best) used.add(best[1].id);
            return { key: t.key, section: t.section, text: t.text, notes: t.notes, due: best ? this.daysAway(best[1].start) : null };
        });
        const extra = deadlines.filter((e) => !used.has(e.id)).map((e) => ({ key: `calendar\n${e.id}`, section: 'Calendar', text: e.title, notes: [], due: this.daysAway(e.start), calendar: true }));
        return { tasks, extra };
    }
    find(key) { const { tasks, extra } = this.all(); return [...tasks, ...extra].find((t) => t.key === key); }

    // Soonest deadline first. After that it takes turns between sections, starting
    // with a different one each day, so nothing at the bottom gets forgotten.
    ranked() {
        const { tasks, extra } = this.all(), open = tasks.filter((t) => !this.memory.skip.includes(t.section));
        const due = [...open.filter((t) => t.due !== null && t.due <= 7), ...extra.filter((t) => t.due <= 3)].sort((a, b) => a.due - b.due);
        const rest = open.filter((t) => !due.includes(t)), sections = [...new Set(rest.map((t) => t.section))];
        const turn = Math.floor((this.dayStart() + DAY / 2) / DAY), piles = sections.map((_, i) => sections[(i + turn) % sections.length])
            .map((s) => rest.filter((t) => t.section === s).sort((a, b) => (this.memory.touched[a.key] || 0) - (this.memory.touched[b.key] || 0)));
        const mixed = [];
        while (piles.some((p) => p.length)) for (const p of piles) if (p.length) mixed.push(p.shift());
        return [...due, ...mixed];
    }
    freeToday() {
        const base = new Date(this.dayStart()), at = (h) => new Date(base).setHours(h, 0, 0, 0);
        return calendar.freeMinutes(this.events, Math.max(this.now(), at(this.memory.from)), at(this.memory.to));
    }

    // Keeps today's picks up to date with the note. Runs every time the note or calendar changes.
    plan() {
        const m = this.memory, name = this.dayName(), before = JSON.stringify(m.day);
        if (!m.day || m.day.name !== name) {
            const left = m.day ? m.day.picks.filter((p) => !p.state) : [];
            // A packed day gets fewer. The number is settled once, so finishing early never adds more.
            const free = this.freeToday(), late = this.events.length ? free < 90 ? 1 : free < 180 ? 2 : 99 : 99;
            m.day = { name, want: Math.max(1, Math.min(m.perDay, late)), closed: 0, swapped: [], picks: left };
        }
        const day = m.day, { tasks, extra } = this.all(), open = [...tasks, ...extra];
        day.picks = day.picks.flatMap((p) => {
            if (p.state || open.some((t) => t.key === p.key)) return [p];
            const [section] = p.key.split('\n');
            if (section === 'calendar') return this.events.length ? [] : [p];
            const renamed = tasks.filter((t) => t.section === section && !day.picks.some((x) => x.key === t.key)).find((t) => alike(t.text, p.text) >= 0.5);
            if (renamed) return [{ ...p, key: renamed.key, text: renamed.text }];
            return [{ ...p, state: 'done' }];           // crossed out or deleted in Obsidian
        });
        const missing = () => day.want - day.picks.length;
        for (const t of this.ranked()) {
            if (missing() <= 0) break;
            if (!day.picks.some((p) => p.key === t.key) && !day.swapped.includes(t.key)) day.picks.push({ key: t.key, section: t.section, text: t.text, state: '' });
        }
        if (JSON.stringify(day) !== before) this.emit('save');
        this.askClaude();
    }
    waiting() { return this.memory.day ? this.memory.day.picks.filter((p) => !p.state) : []; }
    pickOf(key) { return this.memory.day && this.memory.day.picks.find((p) => p.key === key); }

    swap(key) {
        const day = this.memory.day, i = day.picks.findIndex((p) => p.key === key && !p.state);
        if (i < 0) return {};
        const next = this.ranked().find((t) => !day.picks.some((p) => p.key === t.key) && !day.swapped.includes(t.key));
        if (!next) return { error: 'Nothing left to swap it with.' };
        day.swapped.push(key);
        day.picks[i] = { key: next.key, section: next.section, text: next.text, state: '' };
        this.askClaude();
        this.changed();
        return {};
    }
    add(key) {
        const t = this.find(key), day = this.memory.day;
        if (!t || !day || this.pickOf(key)) return {};
        day.swapped = day.swapped.filter((k) => k !== key);
        day.picks.push({ key, section: t.section, text: t.text, state: '' });
        day.want = Math.max(day.want, day.picks.length);
        this.askClaude();
        this.changed();
        return {};
    }
    setPerDay(n) { this.memory.perDay = n; const d = this.memory.day; if (d) { d.want = n; while (d.picks.length > n && d.picks.some((p) => !p.state)) d.picks.splice(d.picks.findLastIndex((p) => !p.state), 1); this.plan(); } this.changed(); }
    skip(section, on) { const m = this.memory; m.skip = m.skip.filter((s) => s !== section); if (on) { m.skip.push(section); if (m.day) m.day.picks = m.day.picks.filter((p) => p.state || p.section !== section); } this.plan(); this.changed(); }

    // Crosses it out in Obsidian. "worked" only counts it for today.
    async finish(key, how = 'done') {
        const p = this.pickOf(key), isCalendar = key.startsWith('calendar\n');
        if (how === 'done' && !isCalendar) {
            let ok = false;
            try { ok = await todo.mark(this.memory.note, key, true); } catch (e) { console.error(e); }
            if (!ok) return { error: "Couldn't cross that out in Obsidian. The note may have moved or changed." };
        }
        this.memory.touched[key] = this.now();
        if (p) p.state = how;
        await this.readNote();
        this.changed();
        return {};
    }
    async undo(key) {
        const p = this.pickOf(key);
        if (!p || !p.state) return {};
        if (p.state === 'done' && !key.startsWith('calendar\n')) {
            let ok = false;
            try { ok = await todo.mark(this.memory.note, key, false); } catch { /* same message */ }
            if (!ok) return { error: "That task isn't in your note anymore." };
        }
        p.state = '';
        await this.readNote();
        this.changed();
        return {};
    }

    // ---- Claude's timer lengths ----
    sizeOf(key) { const s = this.memory.sizes[key]; return s && this.now() - s.time < SIZE_FOR ? s : null; }
    async askClaude(again) {
        const m = this.memory;
        if (!m.claude || !this.claude || this.asking || (!again && this.now() < (this.askAfter || 0))) return;
        const need = this.waiting().filter((p) => !this.sizeOf(p.key)).map((p) => this.find(p.key)).filter(Boolean);
        if (!need.length) return;
        this.asking = true;
        this.emit('change');
        try {
            const got = await this.claude.sizeUp(need.map((t) => ({ ...t, due: t.due === null ? '' : dueText(t.due) })), m.past.slice(-15));
            need.forEach((t, i) => { if (got[i]) m.sizes[t.key] = { ...got[i], time: this.now() }; });
            for (const k of Object.keys(m.sizes)) if (!this.sizeOf(k)) delete m.sizes[k];
            this.claudeState = 'on';
            this.askAfter = this.now() + (got.every(Boolean) ? 0 : 60 * MIN);
        } catch (e) {
            console.error(e);
            this.claudeState = e.why || 'error';
            this.askAfter = this.now() + 60 * MIN;
        }
        this.asking = false;
        this.changed();
        if (this.claudeState === 'on') this.askClaude();        // anything picked while it was thinking
    }

    // ---- The timer ----
    start(key, minutes) {
        const t = this.find(key), n = Math.round(Number(minutes)) || this.lengthOf(key);
        if (!t || this.memory.timer) return { error: this.memory.timer ? 'A timer is already going.' : 'That task is gone from your list.' };
        if (!(n >= 1 && n <= 180)) return { error: 'Pick 1 to 180 minutes.' };
        if (!this.pickOf(key)) this.add(key);
        this.memory.timer = { key, text: t.text, section: t.section, step: (this.sizeOf(key) || {}).step || '', minutes: n, started: this.now(), ends: this.now() + n * MIN, allowed: [] };
        this.changed();
        return {};
    }
    lengthOf(key) { return (this.sizeOf(key) || { minutes: LENGTH }).minutes; }
    get running() { const t = this.memory.timer; return !!t && this.now() < t.ends; }
    get timeUp() { const t = this.memory.timer; return !!t && this.now() >= t.ends; }

    // done: finished it. worked: got somewhere. more: ten extra minutes. stop: never mind.
    async answer(what) {
        const t = this.memory.timer;
        if (!t) return {};
        if (what === 'more') { t.ends = Math.max(this.now(), t.ends) + 10 * MIN; this.changed(); return {}; }
        if (!['done', 'worked', 'stop'].includes(what)) return {};
        if (what !== 'stop') {
            const r = await this.finish(t.key, what);
            if (r.error) return r;
            this.memory.past.push({ text: t.text, planned: t.minutes, took: Math.max(1, Math.round((Math.min(this.now(), t.ends) - t.started) / MIN)), how: what === 'done' ? 'finished' : 'made progress' });
            this.memory.past = this.memory.past.slice(-40);
        }
        this.memory.timer = null;
        this.lastPopup = this.now();
        this.changed();
        return {};
    }
    letIn(name) { const t = this.memory.timer; if (t && name && !t.allowed.includes(name)) { t.allowed.push(name); this.changed(); } return {}; }

    // ---- Popping up ----
    // Only when you're at the PC, there's something left, and nothing's on your calendar.
    shouldPopUp({ idle, activeFor }) {
        const m = this.memory, now = this.now(), hour = new Date(now).getHours();
        return !!(m.note && m.popups && !m.timer && m.day && m.day.name === this.dayName() && this.waiting().length && m.day.closed < QUIET_AFTER
            && hour >= m.from && hour < m.to && idle < 60 && activeFor >= 5 * MIN && now - this.lastPopup >= m.every * MIN
            && !this.events.some((e) => !e.free && !e.allDay && e.start <= now && e.end > now));
    }
    poppedUp() { this.lastPopup = this.now(); }
    closedPopUp() { if (this.memory.day) { this.memory.day.closed++; this.changed(); } return {}; }

    // ---- For the screens ----
    view() {
        const m = this.memory, now = this.now(), { tasks, extra } = this.all(), known = [...tasks, ...extra], start = this.dayStart();
        const dress = (p) => { const t = known.find((x) => x.key === p.key) || p, s = this.sizeOf(p.key); return { key: p.key, section: p.section, text: t.text, short: short(t.text), notes: t.notes || [], due: t.due == null ? '' : dueText(t.due), soon: t.due != null && t.due <= 1, state: p.state || '', minutes: this.lengthOf(p.key), byClaude: !!s, step: s ? s.step : '' }; };
        return {
            note: m.note, noteProblem: this.noteProblem, calendar: !!m.ics, calendarProblem: this.calendarProblem, claude: m.claude, claudeState: this.asking ? 'asking' : this.claudeState,
            picks: m.day ? m.day.picks.map(dress) : [], quiet: !!m.day && m.day.closed >= QUIET_AFTER,
            timer: m.timer && { ...m.timer, short: short(m.timer.text), up: now >= m.timer.ends },
            rest: this.list.sections.map((s) => ({ section: s, skipped: m.skip.includes(s), tasks: tasks.filter((t) => t.section === s && !this.pickOf(t.key)).map(dress) })).concat(tasks.some((t) => !t.section && !this.pickOf(t.key)) ? [{ section: '', skipped: false, tasks: tasks.filter((t) => !t.section && !this.pickOf(t.key)).map(dress) }] : []),
            agenda: this.events.filter((e) => e.end > now && e.start < start + DAY + NEW_DAY * 60 * MIN && !calendar.isDeadline(e)).map(({ title, start: s, end, allDay }) => ({ title, start: s, end, allDay })),
            deadlines: this.deadlines().map((e) => ({ title: e.title, when: dueText(this.daysAway(e.start)), date: e.start })),
            settings: { perDay: m.perDay, popups: m.popups, every: m.every, from: m.from, to: m.to, claude: m.claude, block: m.block, sites: m.sites, apps: m.apps },
        };
    }
}
// "Get badge (do tour)" -> "Get badge", for the small windows
const short = (t) => t.replace(/\s*\([^)]*\)/g, '').trim() || t;
function dueText(days) {
    if (days < 0) return 'overdue';
    return days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`;
}
module.exports = { Today, alike };
