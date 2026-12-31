// Time worked each day, the total, and the streak.
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const before = (key, n = 1) => { const [y, m, d] = key.split('-').map(Number); return keyOf(new Date(y, m - 1, d - n, 12)); };
const weekend = (key) => { const [y, m, d] = key.split('-').map(Number); return [0, 6].includes(new Date(y, m - 1, d, 12).getDay()); };
const minutes = (day) => (day ? day.list.reduce((n, s) => n + s.min, 0) : 0);
// One finished task makes a day count. Before 1.8, a finished step of a bigger task does too.
const counts = (day) => !!day && (day.done > 0 || day.list.some((s) => s.how === 'step'));

function dayOf(days, key) {
    return (days[key] = days[key] || { done: 0, list: [] });
}
// Missing one weekday is fine, missing two in a row starts it over. A weekend off changes
// nothing, and finishing something on one still adds to it. Today only counts once you've finished something.
function streak(days, today) {
    let n = 0, missed = 0, key = today;
    if (!counts(days[key])) key = before(key);
    for (; missed < 2; key = before(key)) if (counts(days[key])) { n++; missed = 0; } else if (!weekend(key)) missed++;
    return n;
}
function summary(days, today) {
    return { today: minutes(days[today]), total: Object.values(days).reduce((n, d) => n + minutes(d), 0), streak: streak(days, today) };
}
module.exports = { keyOf, dayOf, minutes, streak, summary };
