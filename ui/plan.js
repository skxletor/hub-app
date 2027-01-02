// The brains of the Workouts page: the exercises, the quality points (QP), and the rules that build a
// split. No internet and no AI, just rules. It knows nothing about the screen.
const Plan = (() => {
const REAR = ['Rear delt fly', 'Face pull'];       // the back of the shoulder, so these go on pull days, not push days
const MUSCLES = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Quads', 'Hamstrings', 'Calves', 'Abs'];
// Exercise | muscles that help (half a point per set) | M = big barbell lift, C = other lift that uses several muscles
const LIB = {
  Chest: ['Bench press|Triceps,Shoulders|M', 'Incline dumbbell press|Shoulders,Triceps|C', 'Chest dip|Triceps,Shoulders|C', 'Cable fly||', 'Machine chest press|Triceps,Shoulders|C', 'Push-up|Triceps,Shoulders|C'],
  Back: ['Barbell row|Biceps|M', 'Pull-up|Biceps|C', 'Lat pulldown|Biceps|C', 'Seated cable row|Biceps|C', 'One-arm dumbbell row|Biceps|C'],
  Shoulders: ['Overhead press|Triceps|M', 'Lateral raise||', 'Dumbbell shoulder press|Triceps|C', 'Rear delt fly|Back|', 'Face pull|Back|'],
  Biceps: ['Barbell curl||', 'Hammer curl||', 'Incline curl||', 'Preacher curl||'],
  Triceps: ['Rope pushdown||', 'Overhead extension||', 'Close-grip bench|Chest,Shoulders|C', 'Skull crusher||'],
  Quads: ['Squat|Hamstrings|M', 'Leg press|Hamstrings|C', 'Leg extension||', 'Bulgarian split squat|Hamstrings|C', 'Walking lunge|Hamstrings|C'],
  Hamstrings: ['Deadlift|Back,Quads|M', 'Leg curl||', 'Romanian deadlift|Back|C', 'Good morning|Back|C'],
  Calves: ['Standing calf raise||', 'Seated calf raise||'],
  Abs: ['Hanging leg raise||', 'Cable crunch||', 'Plank||'],
};
// More to add or swap in by hand. Hub doesn't pick these itself, so its plans stay simple.
const MORE = {
  Chest: ['Smith machine bench press|Triceps,Shoulders|C', 'Smith machine incline press|Shoulders,Triceps|C', 'Incline bench press|Shoulders,Triceps|M', 'Decline bench press|Triceps,Shoulders|C', 'Dumbbell bench press|Triceps,Shoulders|C', 'Machine incline press|Shoulders,Triceps|C', 'Pec deck||', 'Dumbbell fly||', 'Low-to-high cable fly||', 'High-to-low cable fly||'],
  Back: ['Smith machine row|Biceps|C', 'Chest-supported row|Biceps|C', 'Machine row|Biceps|C', 'T-bar row|Biceps|C', 'Pendlay row|Biceps|M', 'Inverted row|Biceps|C', 'Chin-up|Biceps|C', 'Assisted pull-up|Biceps|C', 'Close-grip lat pulldown|Biceps|C', 'Straight-arm pulldown||', 'Dumbbell shrug||', 'Smith machine shrug||'],
  Shoulders: ['Smith machine shoulder press|Triceps|C', 'Machine shoulder press|Triceps|C', 'Seated dumbbell press|Triceps|C', 'Arnold press|Triceps|C', 'Landmine press|Triceps,Chest|C', 'Cable lateral raise||', 'Machine lateral raise||', 'Front raise||', 'Upright row|Biceps|C', 'Smith machine upright row|Biceps|C', 'Reverse pec deck|Back|', 'Cable rear delt fly|Back|'],
  Biceps: ['Dumbbell curl||', 'EZ-bar curl||', 'Cable curl||', 'Rope hammer curl||', 'Bayesian cable curl||', 'Machine curl||', 'Spider curl||', 'Concentration curl||', 'Reverse curl||'],
  Triceps: ['Smith machine close-grip press|Chest,Shoulders|C', 'Bar pushdown||', 'Single-arm pushdown||', 'Cable overhead extension||', 'Dumbbell kickback||', 'Triceps dip|Chest,Shoulders|C', 'Machine dip|Chest,Shoulders|C', 'Diamond push-up|Chest,Shoulders|C', 'JM press|Chest|C'],
  Quads: ['Smith machine squat|Hamstrings|C', 'Smith machine split squat|Hamstrings|C', 'Smith machine reverse lunge|Hamstrings|C', 'Front squat|Hamstrings|M', 'Hack squat|Hamstrings|C', 'Pendulum squat|Hamstrings|C', 'Belt squat|Hamstrings|C', 'Goblet squat|Hamstrings|C', 'Single-leg press|Hamstrings|C', 'Reverse lunge|Hamstrings|C', 'Step-up|Hamstrings|C', 'Single-leg extension||'],
  Hamstrings: ['Trap bar deadlift|Quads,Back|M', 'Sumo deadlift|Quads,Back|M', 'Smith machine Romanian deadlift|Back|C', 'Dumbbell Romanian deadlift|Back|C', 'Single-leg Romanian deadlift|Back|C', 'Seated leg curl||', 'Lying leg curl||', 'Single-leg curl||', 'Nordic curl||', 'Back extension|Back|C'],
  Calves: ['Smith machine calf raise||', 'Leg press calf raise||', 'Single-leg calf raise||', 'Donkey calf raise||'],
  Abs: ['Machine crunch||', 'Crunch||', 'Decline sit-up||', 'Lying leg raise||', 'Captain\'s chair knee raise||', 'Ab wheel||', 'Side plank||', 'Russian twist||', 'Cable woodchop||', 'Pallof press||'],
};
const listed = (lib) => MUSCLES.flatMap((m) => lib[m].map((t, rank) => { const [n, h, kind] = t.split('|'); return { n, m, help: h ? h.split(',') : [], kind, rank }; }));
const PICKS = listed(LIB), ALL = [...PICKS, ...listed(MORE)];
// Every word you typed has to be in the name, in any order.
const find = (q) => { const words = q.toLowerCase().split(/[\s-]+/).filter(Boolean); return ALL.filter((x) => words.every((w) => x.n.toLowerCase().includes(w))); };
const TYPES = {
  Push: 'Chest,Shoulders,Triceps', Pull: 'Back,Biceps,Shoulders', Legs: 'Quads,Hamstrings,Calves,Abs', Upper: 'Chest,Back,Shoulders,Biceps,Triceps', Lower: 'Quads,Hamstrings,Calves,Abs', 'Full body': MUSCLES.join(),
  Chest: 'Chest,Abs', Back: 'Back,Abs', Shoulders: 'Shoulders,Abs', Arms: 'Biceps,Triceps', 'Chest + back': 'Chest,Back', 'Shoulders + arms': 'Shoulders,Biceps,Triceps',
};
// Weeks run Sunday to Saturday. _ is a rest day.
const PLANS = {
  2: [['Full body', '_/Full body/_/_/Full body/_/_'], ['Upper / lower', '_/Upper/_/_/Lower/_/_']],
  3: [['Full body', '_/Full body/_/Full body/_/Full body/_'], ['Push / pull / legs', '_/Push/_/Pull/_/Legs/_']],
  4: [['Upper / lower', '_/Upper/Lower/_/Upper/Lower/_'], ['Push / pull / legs + full body', '_/Push/Pull/_/Legs/Full body/_']],
  5: [['Push / pull / legs + upper / lower', '_/Push/Pull/Legs/_/Upper/Lower'], ['One muscle a day', '_/Chest/Back/Legs/Shoulders/Arms/_']],
  6: [['Push / pull / legs, twice', '_/Push/Pull/Legs/Push/Pull/Legs'], ['Arnold split', '_/Chest + back/Shoulders + arms/Legs/Chest + back/Shoulders + arms/Legs']],
};
const BASE = { Chest: 1, Back: 1.2, Shoulders: 0.9, Biceps: 0.8, Triceps: 0.8, Quads: 1, Hamstrings: 0.9, Calves: 0.6, Abs: 0.6 };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PER_SET = 3;             // rough minutes per set, resting included
// What the questions start on. focus: the muscles you spent points on, in the order you spent them.
const FIRST = { days: 4, layout: 0, mins: 60, ex: 6, sets: 3, weeks: 8, focus: [] };
// The least and most each answer can be.
const RANGE = { days: [2, 6], mins: [30, 120], ex: [2, 10], sets: [1, 6], weeks: [2, 16] };
const fits = (a) => Math.max(1, Math.min(a.ex, Math.floor(a.mins / (a.sets * PER_SET))));
const BUDGET = 12;             // focus points you get, whatever the plan
const addQP = (q, x) => { q[x.m] = (q[x.m] || 0) + x.s; for (const h of x.help) q[h] = (q[h] || 0) + x.s / 2; };
const qpOf = (week) => { const q = {}; for (const d of week) if (d) d.ex.forEach((x) => addQP(q, x)); return q; };
const reps = (x) => (/plank$/i.test(x.n) ? '45 sec' : x.kind ? '6-10' : '10-15');
const num = (n) => String(Math.round(n * 10) / 10);
const signed = (d) => (d > 0 ? '+' : '\u2212') + num(Math.abs(d));
// What a week gains and loses when one exercise turns into another, or changes its number of sets.
function change(from, to) {
  const q0 = {}, q1 = {}, bits = [];
  addQP(q0, from); addQP(q1, to);
  for (const m of MUSCLES) { const d = (q1[m] || 0) - (q0[m] || 0); if (d) bits.push({ d, t: `${m} ${signed(d)}` }); }
  return bits.sort((a, b) => b.d - a.d);
}
// Picks the exercises with plain rules. Each turn, a day takes the muscle that is furthest behind, then an exercise for it.
function generate(a) {
  const kinds = PLANS[a.days][a.layout][1].split('/'), total = {}, seen = {}, q = {}, used = {};
  kinds.forEach((k) => { total[k] = (total[k] || 0) + 1; });
  const week = kinds.map((k) => { if (k === '_') return null; seen[k] = (seen[k] || 0) + 1; return { kind: k, name: total[k] > 1 ? `${k} ${'ABC'[seen[k] - 1]}` : k, ex: [] }; });
  const owed = (m) => BASE[m] / ((q[m] || 0) + a.sets);
  for (let turn = 0; turn < fits(a); turn++) for (const d of week) {
    if (!d) continue;
    const cost = (x) => x.rank + 8 * (used[x.n] || 0);
    const mine = (m) => d.ex.filter((x) => x.m === m).length, open = (m) => PICKS.filter((x) => x.m === m && (m !== 'Shoulders' || !/^Pu/.test(d.kind) || REAR.includes(x.n) === (d.kind === 'Pull')) && !d.ex.some((y) => y.n === x.n));
    const m = TYPES[d.kind].split(',').filter((k) => open(k).length).sort((x, y) => owed(y) / (1 + mine(y)) - owed(x) / (1 + mine(x)))[0];
    if (!m) continue;
    const x = open(m).sort((y, z) => cost(y) - cost(z))[0], e = { n: x.n, m, help: x.help, kind: x.kind, s: a.sets, r: reps(x) };
    d.ex.push(e); used[x.n] = (used[x.n] || 0) + 1; addQP(q, e);
  }
  focusOn(week, a);
  const order = { M: 0, C: 1, '': 2 };
  for (const d of week) if (d) d.ex.sort((x, y) => order[x.kind] - order[y.kind]);
  return week;
}
const MOST = 3;       // focus points one muscle can take
// How much QP each muscle should get. Muscles with no points give first, starting with whoever has the most,
// and never end up above a muscle you care about if that can be helped. What they give is shared by points.
function goals(q0, p) {
  const sum = (f) => MUSCLES.reduce((n, m) => n + f(m), 0), low = Math.min(...MUSCLES.map((m) => p[m])), out = {};
  const wants = (m) => p[m] > low, n = MUSCLES.filter(wants).length, share = sum((m) => (wants(m) ? p[m] : 0));
  const keep = (m, at) => Math.min(q0[m], Math.max(at, 0.55 * q0[m]));       // nobody gives up more than about half
  let L = Math.max(...MUSCLES.map((m) => q0[m])), F = 0;
  for (; L > 0; L -= 0.25) {
    F = sum((m) => (wants(m) ? 0 : q0[m] - keep(m, L)));
    if (F >= 3 * share || (F >= 2 * share && MUSCLES.every((m) => !wants(m) || q0[m] + F * p[m] / share >= L))) break;
  }
  const short = 1.5 * (1 - Math.min(1, F / (2 * share)));       // not enough to go around? then more points also beats fewer points
  for (const m of MUSCLES) out[m] = wants(m) ? Math.max(q0[m] + 0.7 * (p[m] - low), q0[m] + F * p[m] / share + short * (p[m] - share / n)) : keep(m, L);
  return out;
}
// Shuffles sets and swaps exercises, one small change at a time, as long as it gets closer to those goals.
// Workouts stay the same length. An upper body exercise can land on a leg day (or the other way) if that's what it takes.
function focusOn(week, a) {
  if (!a.focus.length) return;
  const p = {}, q = {}, days = week.filter(Boolean), now = qpOf(week), times = {};
  for (const m of MUSCLES) { p[m] = a.focus.filter((x) => x === m).length; q[m] = now[m] || 0; }
  if (new Set(Object.values(p)).size === 1) return;
  const want = goals(q, p), put = (x, s) => { q[x.m] += s; for (const h of x.help) q[h] += s / 2; };
  for (const d of days) for (const x of d.ex) times[x.n] = (times[x.n] || 0) + 1;
  const off = () => { let n = 0; for (const m of MUSCLES) { const e = q[m] - want[m]; n += e * e * (p[m] && e < 0 ? 8 : 1); } return n; };
  const fair = (x, d) => x.m !== 'Shoulders' || !/^Pu/.test(d.kind) || REAR.includes(x.n) === (d.kind === 'Pull');
  const guest = (d) => d.ex.filter((x) => !TYPES[d.kind].split(',').includes(x.m)).length;
  for (let turn = 0; turn < 60; turn++) {
    let best = -0.01, go = null; const was = off();
    for (const d of days) for (const y of d.ex) {
      for (const x of d.ex) if (x !== y && y.s > 2 && x.s < a.sets + 2) {
        put(x, 1); put(y, -1);
        const c = off() - was + 0.4 * ((x.s + 1 - a.sets) ** 2 - (x.s - a.sets) ** 2 + (y.s - 1 - a.sets) ** 2 - (y.s - a.sets) ** 2);
        put(x, -1); put(y, 1);
        if (c < best) { best = c; go = () => { x.s++; y.s--; put(x, 1); put(y, -1); }; }
      }
      for (const n of PICKS) {
        if (d.ex.some((x) => x.n === n.n) || !fair(n, d)) continue;
        const e = { n: n.n, m: n.m, help: n.help, kind: n.kind, s: y.s, r: reps(n) }, own = TYPES[d.kind].split(',').includes(n.m);
        if (!own && TYPES[d.kind].split(',').includes(y.m) && guest(d) >= Math.floor(d.ex.length / 2)) continue;
        put(e, e.s); put(y, -y.s);
        const c = off() - was + (own ? 0 : 1.5) + (times[n.n] ? 0.8 : 0) + n.rank * 0.1 - (TYPES[d.kind].split(',').includes(y.m) ? 0 : 1.5) + (y.kind === 'M' ? 1 : 0) + 0.3;
        put(e, -e.s); put(y, y.s);
        if (c < best) { best = c; go = () => { d.ex[d.ex.indexOf(y)] = e; put(e, e.s); put(y, -y.s); times[y.n]--; times[n.n] = (times[n.n] || 0) + 1; }; }
      }
    }
    if (!go) break;
    go();
  }
}
const seenQP = {}, planQP = (a) => { const k = JSON.stringify(a); return seenQP[k] || (seenQP[k] = qpOf(generate(a))); };       // remembers answers it already worked out

// What kind of movement an exercise is, going by its name. The first match wins.
const MOVES = [/calf/i, /rear|reverse pec|face pull/i, /lateral raise/i, /front raise/i, /upright row/i, /shrug/i, /leg curl|nordic|single-leg curl/i, /deadlift|good morning|back extension/i, /lunge|split squat|step-up/i, /squat|leg press|single-leg press/i, /leg extension/i, /leg raise|knee raise/i, /plank|pallof|ab wheel/i, /crunch|sit-up/i, /twist|woodchop/i, /pulldown|pull-up|chin-up/i, /\brow\b/i, /fly|pec deck/i, /incline.*press/i, /overhead extension|skull/i, /pushdown|kickback/i, /curl/i, /press|dip|push-up|bench/i];
const moveOf = (x) => `${x.m}${MOVES.findIndex((re) => re.test(x.n))}`;
// A new week just like this one, with other exercises: same days, same sets, same main muscles, and the
// closest thing it can find to each lift. others: exercises from your other splits, to stay away from if it can.
function derive(week, others = []) {
  const old = new Set(week.flatMap((d) => (d ? d.ex.map((x) => x.n) : []))), seen = new Set(others), used = {};
  return week.map((d) => {
    if (!d) return null;
    const ex = [];
    for (const x of d.ex) {
      const cost = (y) => 3 * change({ ...x, s: 2 }, { ...y, s: 2 }).reduce((n, c) => n + Math.abs(c.d), 0) + (moveOf(x) === moveOf(y) ? 0 : 4) + (x.kind === y.kind ? 0 : 0.5) + (old.has(y.n) ? 20 : 0) + 5 * (used[y.n] || 0) + (seen.has(y.n) ? 1.5 : 0) + y.rank * 0.05;
      const y = ALL.filter((z) => z.m === x.m && z.n !== x.n && !ex.some((e) => e.n === z.n)).sort((p, q) => cost(p) - cost(q))[0];
      if (!y) { ex.push({ ...x }); continue; }
      used[y.n] = (used[y.n] || 0) + 1;
      const timed = /plank$/i.test(x.n) !== /plank$/i.test(y.n);        // seconds instead of reps
      ex.push({ n: y.n, m: y.m, help: y.help, kind: y.kind, s: x.s, r: timed || !x.r || !x.kind !== !y.kind ? reps(y) : x.r });
    }
    return { name: d.name, ex };
  });
}
// ---- Start dates ----
// Dates are text like 2027-01-04, so comparing them as text puts them in order.
// data.cur is the split you're using. Any other split either has no start date or one that hasn't come yet.
function setStart(data, id, date, today) {
  const p = data.splits.find((x) => x.id === id), old = data.splits.find((x) => x.id === data.cur);
  p.start = date;
  if (date && date <= today) { if (old && old !== p) old.start = ''; data.cur = id; } else if (old === p) data.cur = 0;
}
// Switches to a split once its day comes. True if it switched.
function due(data, today) {
  const ready = data.splits.filter((x) => x.id !== data.cur && x.start && x.start <= today).sort((x, y) => (x.start < y.start ? 1 : -1));
  if (!ready.length) return false;
  for (const x of ready.slice(1)) x.start = '';
  setStart(data, ready[0].id, ready[0].start, today);
  return true;
}
const addDays = (date, n) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
// Week 1 is the first 7 days, starting on the start date.
const weekOf = (start, today) => (start ? Math.max(1, Math.floor((Date.parse(today) - Date.parse(start)) / 864e5 / 7) + 1) : 1);
// Reads a split written out as text, like this. An exercise Hub doesn't know needs its muscle: "Zercher squat (Quads) 3 x 8".
//   Split: My split
//   Weeks: 8
//   Monday: Upper A
//   Bench press 3 x 6-10
function read(text) {
  const lines = String(text || '').split(/\r?\n/).map((x) => x.replace(/^[\s*>-]+/, '').trim()).filter((x) => x && !x.startsWith('```'));
  const a = { ...FIRST, focus: [] }, week = Array(7).fill(null), wrong = (line) => ({ error: `Hub couldn't read this line: "${line.slice(0, 60)}"` });
  let name = '', day = null;
  for (const line of lines) {
    const [, key, value] = /^([a-z]+):\s*(.*)$/i.exec(line) || [], k = (key || '').toLowerCase(), d = DAYS.findIndex((x) => x.toLowerCase() === k), n = Number(value);
    if (k === 'split') name = value;
    else if (k === 'goal') continue;             // from when you could pick strength
    else if (RANGE[k] && Number.isInteger(n)) a[k] = n;
    else if (k === 'layout' && Number.isInteger(n)) a.layout = n - 1;
    else if (k === 'focus') a.focus = value.split(',').flatMap((x) => { const [, m, c] = /^\s*([a-z]+)\s+(\d)\s*$/i.exec(x) || []; return m ? Array(Number(c)).fill(m[0].toUpperCase() + m.slice(1).toLowerCase()) : []; });
    else if (d >= 0) { day = null; if (value && value.toLowerCase() !== 'rest') week[d] = day = { name: value, ex: [] }; }
    else {
      const [, what, m, s, r] = /^(.+?)\s*(?:\(([a-z]+)\))?\s+(\d+)\s*x\s*(.+)$/i.exec(line) || [], known = what && ALL.find((x) => x.n.toLowerCase() === what.toLowerCase()), own = m && MUSCLES.find((x) => x.toLowerCase() === m.toLowerCase());
      if (!day || !(known || own)) return wrong(line);
      day.ex.push(known ? { n: known.n, m: known.m, help: known.help, kind: known.kind, s: Number(s), r } : { n: what, m: own, help: [], kind: '', s: Number(s), r });
    }
  }
  if (!name || !week.some(Boolean)) return { error: "That isn't a split. Copy the whole thing, starting from the line that says Split." };
  return { name, a, week };
}

return { MUSCLES, ALL, PLANS, DAYS, PER_SET, FIRST, RANGE, MOST, BUDGET, fits, qpOf, planQP, reps, num, signed, change, generate, derive, read, find, setStart, due, addDays, weekOf };
})();
if (typeof module !== 'undefined') module.exports = Plan;
