// The game part: time worked each day, points, levels and streaks.
const FINISH = 10;                              // points for finishing a task, on top of 1 a minute
const COUNTS = 10;                              // minutes that make a day count toward the streak
const KEEP = 800;                               // days of history

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const before = (key, n = 1) => { const [y, m, d] = key.split('-').map(Number); return keyOf(new Date(y, m - 1, d - n, 12)); };
const weekend = (key) => { const [y, m, d] = key.split('-').map(Number); return [0, 6].includes(new Date(y, m - 1, d, 12).getDay()); };
const minutes = (day) => (day ? day.list.reduce((n, s) => n + s.min, 0) : 0);

function dayOf(days, key) {
    if (!days[key]) { days[key] = { done: 0, list: [] }; for (const old of Object.keys(days).sort().slice(0, -KEEP)) delete days[old]; }
    return days[key];
}
const points = (days) => Object.values(days).reduce((n, d) => n + minutes(d) + d.done * FINISH, 0);
// Level 1 takes 60 points, level 2 takes 120 more, level 3 another 180, and so on.
function level(total) {
    let n = 1, into = total;
    while (into >= n * 60) { into -= n * 60; n++; }
    return { level: n, into, need: n * 60 };
}
// Missing one weekday is fine, missing two in a row starts it over. A weekend off changes
// nothing, and working on one still adds to it. Today only counts once you've done something.
function streak(days, today) {
    let n = 0, missed = 0, key = today;
    if (minutes(days[key]) < COUNTS) key = before(key);
    for (; missed < 2; key = before(key)) if (minutes(days[key]) >= COUNTS) { n++; missed = 0; } else if (!weekend(key)) missed++;
    return n;
}
function summary(days, today, goal) {
    const total = points(days);
    return { today: minutes(days[today]), goal, streak: streak(days, today), points: total, ...level(total) };
}
// Time per section over the last 7 days, biggest first.
function week(days, today) {
    const by = {};
    for (let i = 0, key = today; i < 7; i++, key = before(key)) for (const s of (days[key] || { list: [] }).list) by[s.section || 'Other'] = (by[s.section || 'Other'] || 0) + s.min;
    return Object.entries(by).sort((a, b) => b[1] - a[1]).map(([section, min]) => ({ section, min }));
}
module.exports = { FINISH, keyOf, dayOf, minutes, points, level, streak, summary, week };
