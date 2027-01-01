// The brains of the Today page: slots you fill in, one timer, and one
// question a day. It never picks, guesses or reads anything for you.
// It knows nothing about windows, so the look can change without touching this.
const { EventEmitter } = require('events');
const progress = require('./progress');

const MIN = 60 * 1000;
const SLOTS = 3, MOST = 12;                      // blank ones each day, and how many it can grow to
const LENGTH = 25;                              // minutes in a slot you haven't changed
const NEW_DAY = 4;                              // 1am still counts as tonight
const DEFAULTS = {
    slots: null, slotsDay: '', timer: null, days: {}, greet: true, greeted: '', block: true,
    sites: ['YouTube', 'Instagram', 'TikTok', 'Reddit', 'X', 'Netflix', 'Twitch', 'Hulu', 'Disney+', 'Discord', 'LinkedIn'],
    apps: ['Steam', 'Discord', 'Epic Games', 'RobloxPlayer', 'Minecraft', 'Rocket League', 'Apex Legends', 'Stardew Valley'],
};
const KEEPS = [...Object.keys(DEFAULTS), 'muted', 'spot', 'small'];        // spot and small: where you left the little timer
const empty = () => ({ text: '', minutes: LENGTH, done: false, youtube: false });
const isYouTube = (site) => /youtu\.?be/i.test(site);
const blank = () => Array.from({ length: SLOTS }, empty);
const clean = (text) => String(text == null ? '' : text).replace(/\s+/g, ' ').slice(0, 200);
const length = (v) => { const n = Math.round(Number(v)); return n >= 1 && n <= 180 ? n : 0; };

class Today extends EventEmitter {
    // memory is the saved settings object. now() can be swapped for testing.
    constructor({ memory, now = Date.now }) {
        super();
        Object.assign(this, { memory, now });
        // Up to 1.7 this also held the Obsidian note, the calendar link and everything Claude wrote.
        for (const k of Object.keys(memory)) if (!KEEPS.includes(k)) delete memory[k];
        for (const [k, v] of Object.entries(DEFAULTS)) if (memory[k] === undefined) memory[k] = structuredClone(v);
        const t = memory.timer;
        if (t && t.slot === undefined) {        // a timer that was going during the update
            memory.slots = blank();
            memory.slots[0] = { text: clean(t.text), minutes: length(t.minutes) || LENGTH, done: false };
            memory.slotsDay = this.today();
            memory.timer = { slot: 0, text: clean(t.text), started: t.started, ends: t.ends, away: t.away || 0, paused: t.paused || 0 };
        }
        this.roll();
    }
    changed(save = true) { if (save) this.emit('save'); this.emit('change'); }
    today(t = this.now()) { return progress.keyOf(t - NEW_DAY * 60 * MIN); }

    // ---- The slots ----
    // Every day starts blank. A timer that's still going gets to finish first.
    roll() {
        const m = this.memory;
        if (m.timer || (m.slots && m.slotsDay === this.today())) return;
        m.slots = blank();
        m.slotsDay = this.today();
        this.changed();
    }
    slot(n) { return this.memory.slots[n]; }
    // youtube: this one needs it, so it stays open during its timer. It's picked before you start
    // and locked after, like everything else. Emptying the slot turns it back off.
    setSlot(n, { text, minutes, youtube } = {}) {
        const x = this.slot(n), t = this.memory.timer;
        if (!x || x.done || (t && t.slot === n)) return {};
        if (minutes !== undefined && !length(minutes)) return { error: 'Pick 1 to 180 minutes.' };
        const was = JSON.stringify(x);
        if (text !== undefined) x.text = clean(text);
        if (minutes !== undefined) x.minutes = length(minutes);
        if (youtube !== undefined) x.youtube = !!youtube;
        if (!x.text.trim()) x.youtube = false;
        if (JSON.stringify(x) !== was) this.changed();
        return {};
    }
    // One more slot at the bottom. If you just added one and it's still blank, that one does.
    add() {
        const all = this.memory.slots, last = all[all.length - 1];
        if (all.length > SLOTS && !last.text.trim()) return {};
        if (all.length >= MOST) return { error: `${MOST} is the most Hub can hold in a day.` };
        all.push(empty());
        this.changed();
        return {};
    }
    // Takes a row out for good. There are always at least 3, so a blank one fills in at the bottom.
    // What it already added to the log and the streak stays.
    remove(n) {
        const all = this.memory.slots, t = this.memory.timer;
        if (!all[n] || (t && t.slot === n)) return {};
        all.splice(n, 1);
        if (t && t.slot > n) t.slot--;
        while (all.length < SLOTS) all.push(empty());
        this.changed();
        return {};
    }

    // ---- The timer ----
    start(n) {
        const x = this.slot(n);
        if (this.memory.timer) return { error: 'A timer is already going.' };
        if (!x || x.done || !x.text.trim()) return { error: 'Type what you want to do first.' };
        x.text = x.text.trim();
        this.memory.timer = { slot: n, text: x.text, started: this.now(), ends: this.now() + x.minutes * MIN, away: 0, paused: 0, youtube: !!x.youtube };
        this.changed();
        return {};
    }
    // What's blocked right now: your lists, minus YouTube if this timer's thing needs it.
    get blocked() {
        const { timer, sites, apps } = this.memory, youtube = !!timer && !!timer.youtube;
        return { sites: youtube ? sites.filter((x) => !isYouTube(x)) : sites, apps, youtube };
    }
    // Paused still counts as running, so everything stays blocked.
    get running() { const t = this.memory.timer; return !!t && (!!t.paused || this.now() < t.ends); }
    get timeUp() { return !!this.memory.timer && !this.running; }
    pause(on) {
        const t = this.memory.timer;
        if (!t || !this.running || !!t.paused === !!on) return {};
        if (on) t.paused = this.now();
        else { const away = this.now() - t.paused; t.ends += away; t.away += away; t.paused = 0; }
        this.changed();
        return {};
    }
    // done: finished it. worked: time's up but it isn't finished, so the slot stays open and the
    // time still counts. more: ten extra minutes. stop: gives up, and none of the time counts.
    answer(what) {
        const t = this.memory.timer;
        if (!t) return {};
        if (what === 'more') { t.ends = Math.max(t.paused || this.now(), t.ends) + 10 * MIN; this.changed(); return {}; }
        if (!['done', 'worked', 'stop'].includes(what) || (what === 'worked' && !this.timeUp)) return {};
        // Under a minute is just trying things out: it gets crossed off, but the log, calendar, total and streak never see it.
        const worked = Math.min(t.paused || this.now(), t.ends) - t.started - t.away, took = Math.round(worked / MIN), counts = worked >= MIN;
        const day = this.today(t.started);
        if (what !== 'stop' && counts) progress.dayOf(this.memory.days, day).list.push({ at: t.started, min: Math.min(took, 600), text: t.text, how: what });
        if (what === 'done') { if (counts) progress.dayOf(this.memory.days, day).done++; this.slot(t.slot).done = true; }
        this.memory.timer = null;
        this.roll();
        this.changed();
        return {};
    }

    // ---- Time worked ----
    score() { return progress.summary(this.memory.days, this.today()); }
    history() { return { days: this.memory.days, day: this.today(), ...this.score() }; }

    // ---- The one question a day ----
    // The first time you use the PC each day, unless you've already filled something in.
    shouldAsk({ idle, activeFor }) {
        const m = this.memory;
        return m.greet && !m.timer && m.greeted !== this.today() && m.slots.every((x) => !x.text) && new Date(this.now()).getHours() >= 5 && idle < 30 && activeFor >= 10 * 1000;
    }
    asked() { this.memory.greeted = this.today(); this.changed(); }

    // ---- For the screens ----
    view() {
        const m = this.memory;
        return {
            slots: m.slots.map((x, i) => ({ ...x, youtube: !!x.youtube, on: !!m.timer && m.timer.slot === i })), most: MOST, youtube: m.block && m.sites.some(isYouTube),        // the button only shows if YouTube is blocked at all
            timer: m.timer && { ...m.timer, up: this.timeUp }, score: this.score(),
            settings: { greet: m.greet, block: m.block, sites: m.sites, apps: m.apps },
        };
    }
}
module.exports = { Today, KEEPS };
