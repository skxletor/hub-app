// Reads a calendar from its private link. It can only look, never change anything.
const ICAL = require('./vendor/ical.cjs');

const DAY = 24 * 60 * 60 * 1000;
const DUE = /\b(due|exam|midterm|final|quiz|test|hw|homework|assignment|submit|submission|deadline|apply|application|pay|register|registration|renew|turn in)\b/i;

const DO = /^(\W|yo |maybe |try to |need to |gotta |remember to )*(do|make|finish|start|work on|study|read|write|get|buy|call|email|text|ask|clean|fix|build|design|print|send|take|figure out|practice|review|watch|learn|look (into|up|at)|pick up|sign up|set up|mess (around )?with)\b/i;

// Every event between two times, with repeating ones written out.
function events(text, from, to) {
    const cal = new ICAL.Component(ICAL.parse(text)), out = [];
    for (const z of cal.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(z);
    const all = cal.getAllSubcomponents('vevent'), moved = new Map();
    for (const v of all) if (v.hasProperty('recurrence-id')) { const id = v.getFirstPropertyValue('uid'); moved.set(id, [...(moved.get(id) || []), v]); }
    const add = (e, s, f, repeat) => {
        const start = s.toJSDate(), end = f ? f.toJSDate() : start, v = e.component;
        if (end < from || start >= to || (+end === +from && +end > +start) || v.getFirstPropertyValue('status') === 'CANCELLED') return;
        out.push({ id: `${e.uid}@${start.toISOString()}`, title: String(e.summary || '').trim(), start: +start, end: +end, allDay: !!s.isDate, about: String(e.description || '').replace(/<br\s*\/?>|<\/(p|li|div)>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim().slice(0, 800), free: v.getFirstPropertyValue('transp') === 'TRANSPARENT', repeat });
    };
    for (const v of all) {
        if (v.hasProperty('recurrence-id')) continue;
        try {
            const e = new ICAL.Event(v, { strictExceptions: true, exceptions: moved.get(v.getFirstPropertyValue('uid')) || [] });
            if (!e.startDate) continue;
            if (!e.isRecurring()) { add(e, e.startDate, e.endDate, ''); continue; }
            const rule = v.getFirstPropertyValue('rrule'), it = e.iterator();
            for (let n = 0, t; n < 20000 && (t = it.next()); n++) {
                if (t.toJSDate() >= to) break;
                const o = e.getOccurrenceDetails(t);
                add(o.item, o.startDate, o.endDate, rule ? rule.freq : 'DATES');
            }
        } catch { /* one odd event shouldn't hide the rest */ }
    }
    return out.sort((a, b) => a.start - b.start);
}

// Something to get done by then, rather than somewhere to be: "Pay rent", "Dynamics test".
// One-off reminders marked "Free" count too.
// 'busy' is somewhere to be, 'todo' is something to get done, 'note' is just written down there.
// Long one-off events are usually notes to self, not real plans: 5 hours of "do cad today"
// means get it done that day, not that you're busy for 5 hours. Claude can overrule this.
function kindOf(e) {
    if (['DAILY', 'WEEKLY', 'DATES'].includes(e.repeat)) return e.free ? 'note' : 'busy';
    if (isDeadline(e)) return 'todo';
    if (e.free) return 'note';
    const hours = e.allDay ? 0 : (e.end - e.start) / 3600000, long = hours >= 3 || (hours >= 2 && e.title.split(/\s+/).length >= 5);
    return !long ? 'busy' : DO.test(e.title) ? 'todo' : 'note';
}
const isDeadline = (e) => !!e.title && !['DAILY', 'WEEKLY', 'DATES'].includes(e.repeat) && (DUE.test(e.title) || (e.free && !e.allDay));

// Minutes not taken by anything between two times.
function freeMinutes(list, from, to) {
    let at = from, busy = 0;
    for (const e of list.filter((x) => !x.free && !x.allDay && x.end > from && x.start < to).sort((a, b) => a.start - b.start)) {
        const s = Math.max(at, e.start), f = Math.min(to, e.end);
        if (f > s) { busy += f - s; at = f; }
    }
    return Math.max(0, Math.round((to - from - busy) / 60000));
}

function address(link) {
    let u;
    try { u = new URL(String(link).trim().replace(/^webcals?:/i, 'https:')); } catch { return ''; }
    return u.protocol === 'https:' || (process.env.HUB_DATA && u.hostname === 'localhost') ? u.href : '';
}
async function download(link) {
    const r = await fetch(link, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw Object.assign(new Error(`Calendar said ${r.status}`), { friendly: r.status === 404 ? "That link doesn't work. Copy the secret address again." : '' });
    const text = await r.text();
    if (!/^\uFEFF?\s*BEGIN:VCALENDAR/.test(text)) throw Object.assign(new Error('Not a calendar'), { friendly: "That link isn't a calendar file. It should end in .ics." });
    return text;
}
module.exports = { events, isDeadline, kindOf, freeMinutes, address, download, DAY };
