// The brains of the Today page: picks a few tasks a day from the todo note and
// the calendar, runs the timer, and decides when it's okay to pop up.
// It knows nothing about windows, so the look can change without touching this.
const { EventEmitter } = require('events');
const todo = require('./todo');
const calendar = require('./calendar');
const progress = require('./progress');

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
    greet: true, suggest: true, goal: 60, greeted: '', kinds: {}, ideas: null, nope: [], days: {}, eventKinds: {}, pages: {},
    day: null, timer: null, past: [], sizes: {}, touched: {},
};
const inNote = (key) => !/^(calendar|idea)\n/.test(key);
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
        return this.events.filter((e) => this.eventKind(e) === 'todo' && e.end > from && e.start < to);
    }
    eventKind(e) { return (!['DAILY', 'WEEKLY', 'DATES'].includes(e.repeat) && this.memory.eventKinds[e.title]) || calendar.kindOf(e); }
    busy() { return this.events.filter((e) => this.eventKind(e) === 'busy'); }
    daysAway(t) { return Math.round((new Date(t).setHours(0, 0, 0, 0) - this.dayStart()) / DAY); }

    all() {
        const deadlines = this.deadlines(), used = new Set();
        const tasks = this.list.tasks.filter((t) => !t.done).map((t) => {
            const best = deadlines.map((e) => [alike(t.text, e.title), e]).filter(([n]) => n >= 0.6).sort((a, b) => b[0] - a[0] || a[1].start - b[1].start)[0];
            if (best) used.add(best[1].id);
            return { key: t.key, section: t.section, text: t.text, notes: t.notes, kind: best ? 'important' : this.kindOf(t), due: best ? this.daysAway(best[1].start) : null };
        });
        const extra = deadlines.filter((e) => !used.has(e.id)).map((e) => ({ key: `calendar\n${e.id}`, section: 'Calendar', text: e.title, notes: [], about: e.about || '', kind: 'important', due: this.daysAway(e.start), calendar: true }));
        return { tasks, extra };
    }
    find(key) { const { tasks, extra } = this.all(); return [...tasks, ...extra].find((t) => t.key === key) || (key.startsWith('idea\n') && this.pickOf(key) ? { key, section: 'Idea', text: this.pickOf(key).text, notes: [], kind: 'task', due: null } : undefined); }

    // What you said wins, then a "!" in the note, then Claude. Without any of those, "??" means it's just a thought.
    kindOf(t) {
        const k = this.memory.kinds[t.key];
        if (k && k.by === 'you') return k.kind;
        if (/!\s*$/.test(t.text)) return 'important';
        return k ? k.kind : /\?\?\s*$/.test(t.text) ? 'note' : 'task';
    }
    setKind(key, kind) {
        this.memory.kinds[key] = { kind, by: 'you' };
        const day = this.memory.day;
        if (day && kind === 'note') day.picks = day.picks.filter((p) => p.key !== key || p.state || (this.memory.timer && this.memory.timer.key === key));
        this.plan();
        this.changed();
        return {};
    }

    // Soonest deadline first. After that it takes turns between sections, starting
    // with a different one each day, so nothing at the bottom gets forgotten.
    ranked() {
        const { tasks, extra } = this.all(), open = tasks.filter((t) => !this.memory.skip.includes(t.section));
        const due = [...open.filter((t) => t.due !== null && t.due <= 7), ...extra.filter((t) => t.due <= 3)].sort((a, b) => a.due - b.due);
        const rest = open.filter((t) => !due.includes(t) && t.kind !== 'note'), important = this.takeTurns(rest.filter((t) => t.kind === 'important')), others = this.takeTurns(rest.filter((t) => t.kind !== 'important'));
        // Two important ones, then something else, so the rest still gets a chance.
        const mixed = [];
        while (important.length || others.length) mixed.push(...important.splice(0, 2), ...others.splice(0, 1));
        return [...due, ...mixed];
    }
    takeTurns(rest) {
        const sections = [...new Set(rest.map((t) => t.section))];
        const turn = Math.floor((this.dayStart() + DAY / 2) / DAY), piles = sections.map((_, i) => sections[(i + turn) % sections.length])
            .map((s) => rest.filter((t) => t.section === s).sort((a, b) => (this.memory.touched[a.key] || 0) - (this.memory.touched[b.key] || 0)));
        const mixed = [];
        while (piles.some((p) => p.length)) for (const p of piles) if (p.length) mixed.push(p.shift());
        return mixed;
    }
    freeToday() {
        const base = new Date(this.dayStart()), at = (h) => new Date(base).setHours(h, 0, 0, 0);
        return calendar.freeMinutes(this.busy(), Math.max(this.now(), at(this.memory.from)), at(this.memory.to));
    }

    // Keeps today's picks up to date with the note. Runs every time the note or calendar changes.
    plan() {
        const m = this.memory, name = this.dayName(), before = JSON.stringify(m.day);
        if (!m.day || m.day.name !== name) {
            const left = m.day ? m.day.picks.filter((p) => !p.state) : [];
            // A packed day gets fewer. The number is settled once, so finishing early never adds more.
            const free = this.freeToday(), late = this.busy().length ? free < 90 ? 1 : free < 180 ? 2 : 99 : 99;
            m.day = { name, want: Math.max(1, Math.min(m.perDay, late)), closed: 0, swapped: [], picks: left };
        }
        const day = m.day, { tasks, extra } = this.all(), open = [...tasks, ...extra];
        day.picks = day.picks.flatMap((p) => {
            if (p.state || open.some((t) => t.key === p.key)) return [p];
            const [section] = p.key.split('\n');
            if (section === 'idea') return [p];
            if (section === 'calendar') return this.events.length ? [] : [p];
            const renamed = tasks.filter((t) => t.section === section && !day.picks.some((x) => x.key === t.key)).find((t) => alike(t.text, p.text) >= 0.5);
            if (renamed) return [{ ...p, key: renamed.key, text: renamed.text }];
            return [{ ...p, state: 'done' }];           // crossed out or deleted in Obsidian
        });
        const missing = () => day.want - day.picks.length;
        for (const t of this.ranked()) {
            if (missing() <= 0) break;
            if (!day.picks.some((p) => p.key === t.key) && !day.swapped.includes(t.key)) day.picks.push({ key: t.key, section: t.section, text: t.text, state: '', auto: true });
        }
        if (JSON.stringify(day) !== before) this.emit('save');
        this.askClaude();
        this.think();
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
        const p = this.pickOf(key);
        if (how === 'done' && inNote(key)) {
            let ok = false;
            try { ok = await todo.mark(this.memory.note, key, true); } catch (e) { console.error(e); }
            if (!ok) return { error: "Couldn't cross that out in Obsidian. The note may have moved or changed." };
        }
        this.memory.touched[key] = this.now();
        if (p) p.state = how;
        if (how === 'done') progress.dayOf(this.memory.days, this.today()).done++;
        await this.readNote();
        this.changed();
        return {};
    }
    async undo(key) {
        const p = this.pickOf(key);
        if (!p || !p.state) return {};
        if (p.state === 'done' && inNote(key)) {
            let ok = false;
            try { ok = await todo.mark(this.memory.note, key, false); } catch { /* same message */ }
            if (!ok) return { error: "That task isn't in your note anymore." };
        }
        if (p.state === 'done') { const d = progress.dayOf(this.memory.days, this.today()); d.done = Math.max(0, d.done - 1); }
        p.state = '';
        await this.readNote();
        this.changed();
        return {};
    }

    // ---- Notes, important things and ideas ----
    // Once a day for ideas, and again when new lines show up in the note (at most every 10 minutes).
    async think(again) {
        const m = this.memory, now = this.now(), name = this.dayName(), tasks = this.list.tasks.filter((t) => !t.done);
        const wantIdeas = m.suggest && (again || !m.ideas || m.ideas.name !== name), ahead = this.events.filter((e) => e.end > now && e.title && !/^sleep$/i.test(e.title)).slice(0, 60);
        const oneOff = (e) => !['DAILY', 'WEEKLY', 'DATES'].includes(e.repeat), unsorted = tasks.some((t) => !m.kinds[t.key]) || ahead.some((e) => oneOff(e) && !m.eventKinds[e.title]);
        if (!m.claude || !this.claude || !this.claude.think || this.thinking || !tasks.length || !(wantIdeas || unsorted) || (!again && now < (this.thinkAfter || 0))) return;
        this.thinking = true;
        this.thinkAfter = now + 10 * MIN;
        this.emit('change');
        try {
            const when = (t) => new Date(t).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
            const { kinds, ideas, events = new Map() } = await this.claude.think({
                now: when(now), todo: tasks.map((t, n) => ({ n, section: t.section, line: t.text, notes: t.notes })),
                calendar: ahead.map((e, n) => ({ n: oneOff(e) ? n : undefined, what: e.title, details: (e.about || '').slice(0, 300) || undefined, hours: e.allDay ? undefined : Math.round((e.end - e.start) / 360000) / 10, when: when(e.start), allDay: e.allDay || undefined, repeats: e.repeat ? true : undefined })),
                finished: m.past.slice(-10).map((p) => p.text), turnedDown: m.nope,
            }, tasks.length);
            const first = !Object.keys(m.kinds).length;
            tasks.forEach((t, i) => { if (!(m.kinds[t.key] && m.kinds[t.key].by === 'you') && (kinds[i] || !m.kinds[t.key])) m.kinds[t.key] = { kind: kinds[i] || (/\?\?\s*$/.test(t.text) ? 'note' : 'task') }; });
            for (const k of Object.keys(m.kinds)) if (!this.list.tasks.some((t) => t.key === k)) delete m.kinds[k];
            ahead.forEach((e, n) => { if (oneOff(e)) m.eventKinds[e.title] = events.get(n) || calendar.kindOf(e); });
            for (const t of Object.keys(m.eventKinds)) if (!this.events.some((e) => e.title === t)) delete m.eventKinds[t];
            if (wantIdeas) m.ideas = { name, list: ideas.filter((i) => !tasks.some((t) => alike(t.text, i.text) >= 0.8)) };
            // Nothing started yet, so pick again now that it knows what matters.
            if (first && m.day && !m.timer && !m.day.picks.some((p) => p.state)) m.day.picks = m.day.picks.filter((p) => !p.auto);
            this.claudeState = this.claudeState || 'on';
        } catch (e) { console.error(e); this.claudeState = e.why || 'error'; this.thinkAfter = now + 60 * MIN; }
        this.thinking = false;
        this.plan();
        this.changed();
    }
    ideas() { const i = this.memory.ideas; return this.memory.suggest && i && i.name === this.dayName() ? i.list : []; }
    takeIdea(text) {
        const i = this.ideas().find((x) => x.text === text), day = this.memory.day, key = `idea\n${text}`;
        if (!i || !day) return {};
        this.memory.ideas.list = this.memory.ideas.list.filter((x) => x !== i);
        if (!this.pickOf(key)) { day.picks.push({ key, section: 'Idea', text, state: '' }); day.want = Math.max(day.want, day.picks.length); this.memory.sizes[key] = { minutes: i.minutes, step: '', time: this.now() }; }
        this.changed();
        return {};
    }
    dropIdea(text) {
        if (!this.memory.ideas) return {};
        this.memory.ideas.list = this.memory.ideas.list.filter((x) => x.text !== text);
        this.memory.nope = [...this.memory.nope, text].slice(-30);
        this.changed();
        return {};
    }

    // ---- A page for each task ----
    page(key) {
        const t = this.find(key) || this.pickOf(key), p = this.memory.pages[key] || {}, pick = this.pickOf(key), timer = this.memory.timer;
        if (!t) return null;
        return { key, text: t.text, section: t.section, kind: t.kind || 'task', notes: t.notes || [], about: t.about || '', due: t.due == null ? '' : dueText(t.due), state: pick ? pick.state : '', inToday: !!pick, minutes: this.lengthOf(key),
            mine: p.mine || '', summary: p.summary || '', steps: p.steps || [], prompts: p.prompts || [], made: !!p.time, working: this.breaking === key, problem: this.breakProblem && this.breakProblem.key === key ? this.breakProblem.why : '',
            timer: timer && { ends: timer.ends, paused: timer.paused || 0, up: this.timeUp, here: timer.key === key, step: timer.step }, claude: this.memory.claude, worked: Object.values(this.memory.days).flatMap((d) => d.list).filter((s) => s.text === t.text).reduce((n, s) => n + s.min, 0) };
    }
    // Asks Claude once, the first time you open it. After that only when you press the button.
    async breakDown(key, again) {
        const t = this.find(key), old = this.memory.pages[key] || {};
        if (!t || !this.memory.claude || !this.claude || !this.claude.breakDown || this.breaking || (old.time && !again)) return {};
        this.breaking = key;
        this.breakProblem = null;
        this.emit('change');
        try {
            const now = this.now(), when = (x) => new Date(x).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
            const made = await this.claude.breakDown({ task: t.text, section: t.section, subBullets: t.notes, detailsFromCalendar: t.about || undefined, theirNotes: old.mine || undefined, due: t.due == null ? undefined : dueText(t.due), today: when(now), stepsAlreadyDone: (old.steps || []).filter((s) => s.done).map((s) => s.text),
                comingUp: this.events.filter((e) => e.end > now && !/^sleep$/i.test(e.title)).slice(0, 40).map((e) => ({ what: e.title, when: when(e.start), details: (e.about || '').slice(0, 300) || undefined })), restOfTheirList: this.list.tasks.filter((x) => !x.done && x.section === t.section).map((x) => x.text) });
            const mine = (this.memory.pages[key] || {}).mine || '';        // you may have kept typing meanwhile
            this.memory.pages[key] = { ...made, steps: [...(old.steps || []).filter((s) => s.done), ...made.steps], mine, time: now };
        } catch (e) { console.error(e); this.breakProblem = { key, why: e.why || 'error' }; }
        this.breaking = '';
        // Pages of tasks that left your list are kept for a month, in case they come back.
        for (const k of Object.keys(this.memory.pages)) if (!this.find(k) && !this.pickOf(k) && !this.list.tasks.some((x) => x.key === k) && this.now() - (this.memory.pages[k].time || this.memory.pages[k].saved || 0) > 30 * DAY) delete this.memory.pages[k];
        this.changed();
        return {};
    }
    writeNotes(key, text) { this.memory.pages[key] = { ...this.memory.pages[key], mine: String(text).slice(0, 20000), saved: this.now() }; this.emit('save'); return {}; }
    tickStep(key, n, on) { const s = ((this.memory.pages[key] || {}).steps || [])[n]; if (s) { s.done = !!on; this.changed(); } return {}; }

    // ---- Time worked ----
    today() { return progress.keyOf(this.dayStart() + DAY / 2); }
    score() { return progress.summary(this.memory.days, this.today(), this.memory.goal); }
    history() { return { days: this.memory.days, day: this.today(), week: progress.week(this.memory.days, this.today()), ...this.score() }; }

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
    start(key, minutes, step) {
        const t = this.find(key), n = Math.round(Number(minutes)) || this.lengthOf(key);
        if (!t || this.memory.timer) return { error: this.memory.timer ? 'A timer is already going.' : 'That task is gone from your list.' };
        if (!(n >= 1 && n <= 180)) return { error: 'Pick 1 to 180 minutes.' };
        if (!this.pickOf(key)) this.add(key);
        const steps = this.stepsLeft(key), next = step ? steps.find((s) => s.text === step) : steps[0];
        if (next) step = next.text;
        this.memory.timer = { key, part: !!next, text: t.text, section: t.section, step: step || (this.sizeOf(key) || {}).step || '', minutes: n, started: this.now(), ends: this.now() + n * MIN };
        this.changed();
        return {};
    }
    // A task that's been split up runs one step at a time, so its timer is the next step's.
    stepsLeft(key) { return ((this.memory.pages[key] || {}).steps || []).filter((s) => !s.done); }
    lengthOf(key) { return (this.stepsLeft(key)[0] || this.sizeOf(key) || { minutes: LENGTH }).minutes; }
    // Paused still counts as running, so everything stays blocked.
    get running() { const t = this.memory.timer; return !!t && (!!t.paused || this.now() < t.ends); }
    get timeUp() { return !!this.memory.timer && !this.running; }
    pause(on) {
        const t = this.memory.timer;
        if (!t || !this.running || !!t.paused === !!on) return {};
        if (on) t.paused = this.now();
        else { const away = this.now() - t.paused; t.ends += away; t.away = (t.away || 0) + away; t.paused = 0; }
        this.changed();
        return {};
    }

    // done: finished it. worked: got somewhere (only once the time is up). more: ten extra
    // minutes. stop: gives up, and none of the time counts.
    // On a step, "done" ticks off just that step, unless it's the last one or you say the whole thing is done.
    // "next" does the same and goes straight into the next step.
    async answer(what, whole) {
        const t = this.memory.timer;
        if (!t) return {};
        if (what === 'next') {
            const r = await this.answer('done');
            return r.error || !this.stepsLeft(t.key).length || (this.pickOf(t.key) || {}).state ? r : this.start(t.key);
        }
        if (what === 'more') { t.ends = Math.max(t.paused || this.now(), t.ends) + 10 * MIN; this.changed(); return {}; }
        if (!['done', 'worked', 'stop'].includes(what) || (what === 'worked' && !this.timeUp)) return {};
        const was = this.score(), took = Math.round((Math.min(t.paused || this.now(), t.ends) - t.started - (t.away || 0)) / MIN);
        const step = t.part && this.stepsLeft(t.key).find((s) => s.text === t.step), more = !whole && what === 'done' && step && this.stepsLeft(t.key).length > 1;
        if (what !== 'stop') {
            if (more) this.memory.touched[t.key] = this.now();
            else { const r = await this.finish(t.key, what); if (r.error) return r; }
            if (step && what === 'done') step.done = true;
            this.memory.past.push({ text: step ? `${t.text}: ${t.step}` : t.text, planned: t.minutes, took: Math.max(1, took), how: what === 'done' ? 'finished' : 'made progress' });
            this.memory.past = this.memory.past.slice(-40);
        }
        if (took >= 1 && what !== 'stop') progress.dayOf(this.memory.days, progress.keyOf(this.dayStart(t.started) + DAY / 2)).list.push({ at: t.started, min: Math.min(took, 600), text: t.text, section: t.section, how: more ? 'step' : what });
        const now = this.score();
        this.won = what === 'stop' ? null : { points: now.points - was.points, level: now.level, up: now.level > was.level, today: now.today, goal: now.goal, reached: was.today < now.goal && now.today >= now.goal };
        this.memory.timer = null;
        this.lastPopup = this.now();
        this.changed();
        return {};
    }

    // ---- Popping up ----
    // The first time you use the PC each day. "sleep" on the calendar doesn't count as busy.
    shouldGreet({ idle, activeFor }) {
        const m = this.memory, now = this.now();
        return !!(m.note && m.greet && !m.timer && m.day && m.day.name === this.dayName() && m.greeted !== m.day.name && m.day.picks.length && new Date(now).getHours() >= 5
            && idle < 30 && activeFor >= (this.thinking || this.asking ? 60 : 10) * 1000 && !this.busy().some((e) => !e.free && !e.allDay && !/^sleep$/i.test(e.title) && e.start <= now && e.end > now));
    }
    greeted() { this.memory.greeted = this.dayName(); this.lastPopup = this.now(); this.changed(); }
    // Only when you're at the PC, there's something left, and nothing's on your calendar.
    shouldPopUp({ idle, activeFor }) {
        const m = this.memory, now = this.now(), hour = new Date(now).getHours();
        return !!(m.note && m.popups && !m.timer && m.day && m.day.name === this.dayName() && this.waiting().length && m.day.closed < QUIET_AFTER
            && hour >= m.from && hour < m.to && idle < 60 && activeFor >= 5 * MIN && now - this.lastPopup >= m.every * MIN
            && !this.busy().some((e) => !e.free && !e.allDay && e.start <= now && e.end > now));
    }
    poppedUp() { this.lastPopup = this.now(); }
    closedPopUp() { if (this.memory.day) { this.memory.day.closed++; this.changed(); } return {}; }

    // ---- For the screens ----
    view() {
        const m = this.memory, now = this.now(), { tasks, extra } = this.all(), known = [...tasks, ...extra], start = this.dayStart();
        const dress = (p) => { const t = known.find((x) => x.key === p.key) || p, s = this.sizeOf(p.key), left = this.stepsLeft(p.key), steps = ((m.pages[p.key] || {}).steps || []).length; return { key: p.key, section: p.section, text: t.text, short: short(t.text), kind: t.kind || 'task', notes: t.notes || [], due: t.due == null ? '' : dueText(t.due), soon: t.due != null && t.due <= 1, state: p.state || '', minutes: this.lengthOf(p.key), byClaude: !!s || !!left.length, step: left.length ? left[0].text : s ? s.step : '', steps, stepNow: steps - left.length + 1, stepsLeft: left.length, minutesLeft: left.reduce((n, x) => n + x.minutes, 0) }; };
        return {
            note: m.note, noteProblem: this.noteProblem, calendar: !!m.ics, calendarProblem: this.calendarProblem, claude: m.claude, claudeState: this.asking ? 'asking' : this.claudeState,
            picks: m.day ? m.day.picks.map(dress) : [], quiet: !!m.day && m.day.closed >= QUIET_AFTER,
            timer: m.timer && { ...m.timer, steps: ((m.pages[m.timer.key] || {}).steps || []).map((x) => ({ ...x })), partial: !!m.timer.part && this.stepsLeft(m.timer.key).length > 1 && this.stepsLeft(m.timer.key).some((s) => s.text === m.timer.step), short: short(m.timer.text), up: this.timeUp },
            rest: this.list.sections.map((s) => ({ section: s, skipped: m.skip.includes(s), tasks: byKind(tasks.filter((t) => t.section === s && !this.pickOf(t.key))).map(dress) })).concat(tasks.some((t) => !t.section && !this.pickOf(t.key)) ? [{ section: '', skipped: false, tasks: tasks.filter((t) => !t.section && !this.pickOf(t.key)).map(dress) }] : []),
            calendarNotes: this.events.filter((e) => this.eventKind(e) === 'note' && !['DAILY', 'WEEKLY', 'DATES'].includes(e.repeat) && e.end > now && e.start < start + 7 * DAY).slice(0, 8).map((e) => ({ title: e.title, about: e.about || '', start: e.start })),
            agenda: this.busy().filter((e) => e.end > now && e.start < start + DAY + NEW_DAY * 60 * MIN).map(({ title, start: s, end, allDay }) => ({ title, start: s, end, allDay })),
            deadlines: this.deadlines().map((e) => ({ title: e.title, when: dueText(this.daysAway(e.start)), date: e.start })),
            ideas: this.ideas(), thinking: !!this.thinking, score: this.score(), won: this.won || null, hour: new Date(now).getHours(),
            settings: { greet: m.greet, suggest: m.suggest, goal: m.goal, perDay: m.perDay, popups: m.popups, every: m.every, from: m.from, to: m.to, claude: m.claude, block: m.block, sites: m.sites, apps: m.apps },
        };
    }
}
// "Get badge (do tour)" -> "Get badge", for the small windows
const short = (t) => t.replace(/\s*\([^)]*\)/g, '').trim() || t;
const ORDER = ['important', 'task', 'note'], byKind = (l) => [...l].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
function dueText(days) {
    if (days < 0) return 'overdue';
    return days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`;
}
module.exports = { Today, alike };
