// Your workout splits, as they're kept in Hub's settings file. Whatever comes in gets checked first,
// so a mistake on the page can't ruin the file.
const Plan = require('../ui/plan');

const MOST = 50;                                // splits
const words = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').slice(0, n);
const whole = (v, low, high, other) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : other; };
const list = (v) => (Array.isArray(v) ? v : []);
const date = (v) => (/^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '');
const empty = () => ({ splits: [], cur: 0, made: 1 });

function answers(a) {
    const out = {}, count = {};
    for (const [k, [low, high]] of Object.entries(Plan.RANGE)) out[k] = whole(a && a[k], low, high, Plan.FIRST[k]);
    out.layout = whole(a && a.layout, 0, Plan.PLANS[out.days].length - 1, 0);
    out.focus = list(a && a.focus).filter((m) => Plan.MUSCLES.includes(m) && (count[m] = (count[m] || 0) + 1) <= Plan.MOST).slice(0, Plan.BUDGET);
    return out;
}
function exercise(x) {
    if (!x || !Plan.MUSCLES.includes(x.m) || !words(x.n, 60).trim()) return null;
    return { n: words(x.n, 60).trim(), m: x.m, help: list(x.help).filter((m) => Plan.MUSCLES.includes(m) && m !== x.m), kind: ['M', 'C'].includes(x.kind) ? x.kind : '', s: whole(x.s, 1, 10, 3), r: words(x.r, 12) };
}
function split(p) {
    const week = Array.from({ length: 7 }, (_, i) => { const d = list(p.week)[i]; return d ? { name: words(d.name, 24), ex: list(d.ex).slice(0, 30).map(exercise).filter(Boolean) } : null; });
    return { id: p.id, name: words(p.name, 40), start: date(p.start), a: answers(p.a), week };
}
// cur: the split you're using. made: the next new one's number.
function clean(data) {
    const out = empty(), ids = new Set();
    for (const p of list(data && data.splits)) if (p && Number.isInteger(p.id) && p.id > 0 && !ids.has(p.id) && ids.size < MOST) { ids.add(p.id); out.splits.push(split(p)); }
    out.made = Math.max(0, ...ids) + 1;
    if (ids.has(data && data.cur)) {
        out.cur = data.cur;
        const p = out.splits.find((x) => x.id === out.cur);
        p.start = p.start || date(data.started);        // up to 2.0 there was only one date, for the split you were using
    }
    return out;
}
// From text you copied.
function paste(data, text) {
    const now = clean(data), r = Plan.read(text);
    if (r.error) return r;
    if (now.splits.length >= MOST) return { error: `${MOST} splits is the most Hub can hold.` };
    now.splits.push(split({ ...r, id: now.made }));
    return { data: clean(now), id: now.made };
}
module.exports = { clean, paste };
