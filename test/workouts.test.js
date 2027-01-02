const { test } = require('node:test'); const assert = require('node:assert');
const Plan = require('../ui/plan'), { clean, paste } = require('../lib/workouts');
const A = (more) => ({ ...Plan.FIRST, focus: [], ...more }), fill = (o) => Object.entries(o).flatMap(([m, n]) => Array(n).fill(m));
test('every plan fits the time and has the right number of days', () => {
    for (const days of [2, 3, 4, 5, 6]) for (const layout of [0, 1]) for (const mins of [30, 60, 120]) {
        const a = A({ days, layout, mins, focus: ['Chest', 'Chest', 'Quads'] }), week = Plan.generate(a), lifts = week.filter(Boolean); assert.equal(week.length, 7); assert.equal(lifts.length, days);
        for (const d of lifts) { assert(d.ex.length >= 1 && d.ex.reduce((n, x) => n + x.s, 0) * Plan.PER_SET <= mins, `${days} ${layout} ${mins} ${d.name}`); assert.equal(new Set(d.ex.map((x) => x.n)).size, d.ex.length); }
    }
});
test('focus points go to the muscles that got them, evenly', () => {
    const q0 = Plan.planQP(A()), q = Plan.planQP(A({ focus: fill({ Chest: 3, Back: 3, Shoulders: 3, Triceps: 2, Biceps: 1 }) }));
    for (const m of ['Chest', 'Back', 'Shoulders', 'Triceps', 'Biceps']) assert(q[m] > q0[m], m); for (const m of ['Quads', 'Hamstrings', 'Calves']) assert(q[m] < q0[m] && q[m] < q.Biceps, m);
});
test('swaps and sets say what changes', () => {
    const x = (n, s) => ({ ...Plan.ALL.find((y) => y.n === n), s }); assert.deepEqual(Plan.change(x('Barbell row', 3), x('Face pull', 3)).map((c) => c.t), ['Shoulders +3', 'Back \u22121.5', 'Biceps \u22121.5']);
    assert.deepEqual(Plan.change(x('Barbell row', 3), x('Pull-up', 3)), []); assert.deepEqual(Plan.change(x('Overhead press', 3), x('Overhead press', 5)).map((c) => c.t), ['Shoulders +2', 'Triceps +1']);
});
test('what gets saved is always safe to open again', () => {
    for (const bad of [null, undefined, 5, 'x', [], { splits: 3 }, { splits: [null, { id: 'a' }, { id: -1 }] }]) assert.deepEqual(clean(bad), { splits: [], cur: 0, made: 1 });
    const good = { splits: [{ id: 4, name: 'Mine', start: '2027-01-02', a: A({ focus: ['Chest'] }), week: Plan.generate(A()).map((d) => d && { name: d.name, ex: d.ex }) }], cur: 4, made: 5 }; assert.deepEqual(clean(good), good); assert.deepEqual(clean(JSON.parse(JSON.stringify(good))), good);
    const odd = clean({ splits: [{ id: 1, name: 'x'.repeat(99), a: { days: 99, layout: 9, focus: Array(50).fill('Chest') }, week: [{ name: 'D', ex: [{ n: 'A', m: 'Nose' }, { n: 'B', m: 'Chest', s: 999, help: ['Chest', 'Nose'] }] }] }, { id: 1 }], cur: 9 }); assert.equal(odd.splits.length, 1); assert.equal(odd.cur, 0);
    const p = odd.splits[0]; assert.equal(p.name.length, 40); assert.deepEqual([p.a.days, p.a.layout, p.a.focus.length], [6, 1, 3]); assert.equal(p.week.length, 7); assert.deepEqual(p.week[0].ex, [{ n: 'B', m: 'Chest', help: [], kind: '', s: 10, r: '' }]);
});
test('reading a split from text', () => {
    const r = paste(null, 'Split: Mine\r\nGoal: strength\nDays: 4\nEx: 6\nWeeks: 10\nFocus: Chest 3, back 1\nMonday: Upper A\n- bench press 4 x 6-10\n- Zercher squat (Quads) 3 x 8\nTuesday: Rest\nFriday: Lower\nPlank 3 x 45 sec'); assert(!r.error, r.error);
    const p = r.data.splits[0]; assert.equal(p.name, 'Mine'); assert.deepEqual([p.a.goal, p.a.days, p.a.weeks, p.a.focus.join()], [undefined, 4, 10, 'Chest,Chest,Chest,Back']); assert.deepEqual(p.week.map((d) => d && d.name), [null, 'Upper A', null, null, null, 'Lower', null]);
    assert.deepEqual(p.week[1].ex.map((x) => [x.n, x.m, x.s, x.r, x.help.length]), [['Bench press', 'Chest', 4, '6-10', 2], ['Zercher squat', 'Quads', 3, '8', 0]]); assert.equal(p.week[5].ex[0].r, '45 sec');
    for (const bad of ['', 'hello', 'Split: A', 'Split: A\nMonday: B\nMade up thing 3 x 8', 'Split: A\nBench press 3 x 8']) assert(paste(null, bad).error, bad);
});
test('the exercise list makes sense, and searching it works', () => {
    assert.equal(new Set(Plan.ALL.map((x) => x.n.toLowerCase())).size, Plan.ALL.length, 'no doubles');
    for (const x of Plan.ALL) { assert(Plan.MUSCLES.includes(x.m) && ['', 'C', 'M'].includes(x.kind) && x.help.every((m) => Plan.MUSCLES.includes(m) && m !== x.m), x.n); const r = paste(null, `Split: A\nMonday: B\n${x.n} 3 x 8`); assert(!r.error, x.n); assert.equal(r.data.splits[0].week[1].ex[0].m, x.m, x.n); }
    assert(Plan.find('smith').length >= 10); assert.deepEqual(Plan.find('squat smith').map((x) => x.n), ['Smith machine squat', 'Smith machine split squat']); assert.equal(Plan.find('').length, Plan.ALL.length); assert.equal(Plan.find('zercher').length, 0);
});
test('deriving: same shape, new exercises, nearly the same QP', () => {
    const all = []; for (const days of [2, 3, 4, 5, 6]) for (const layout of [0, 1]) { const a = A({ days, layout, focus: ['Chest', 'Chest', 'Back'] }); all.push({ a, week: Plan.generate(a) }); }
    for (const { a, week } of all) {
        const old = new Set(week.flatMap((d) => (d ? d.ex.map((x) => x.n) : []))), was = JSON.stringify(week), next = Plan.derive(week), q0 = Plan.qpOf(week), q1 = Plan.qpOf(next); assert.equal(JSON.stringify(week), was, 'the old one is untouched');
        next.forEach((d, i) => { assert.equal(!d, !week[i]); if (!d) return; assert.deepEqual(d.ex.map((x) => [x.m, x.s]), week[i].ex.map((x) => [x.m, x.s])); assert.equal(new Set(d.ex.map((x) => x.n)).size, d.ex.length, 'no doubles in a day'); for (const x of d.ex) assert(!old.has(x.n), x.n); });
        for (const m of Plan.MUSCLES) assert(Math.abs((q1[m] || 0) - (q0[m] || 0)) <= 2, `${m} ${q0[m]} ${q1[m]}`);
        const again = Plan.derive(week, next.flatMap((d) => (d ? d.ex.map((x) => x.n) : []))); assert.notDeepEqual(again, next, 'a second one is different');
    }
    assert.equal(Plan.derive([{ name: 'D', ex: [{ n: 'My own thing', m: 'Abs', help: [], kind: '', s: 3, r: '9' }] }])[0].ex[0].m, 'Abs');
});
test('start dates: switches on the day, counts weeks, and reads the old way of saving', () => {
    const d = { splits: [1, 2, 3].map((id) => ({ id, start: '' })), cur: 0 }, starts = () => d.splits.map((x) => x.start).join(); Plan.setStart(d, 1, '2027-01-04', '2027-01-04'); assert.equal(d.cur, 1);
    Plan.setStart(d, 2, '2027-03-01', '2027-01-05'); assert.equal(d.cur, 1); assert(!Plan.due(d, '2027-02-28')); assert(Plan.due(d, '2027-03-02')); assert.equal(d.cur, 2); assert.equal(starts(), ',2027-03-01,'); assert(!Plan.due(d, '2027-03-02'));
    Plan.setStart(d, 2, '2027-03-08', '2027-03-02'); assert.equal(d.cur, 0, 'moved later: not using it yet'); Plan.setStart(d, 3, '2027-03-09', '2027-03-02'); assert(Plan.due(d, '2027-04-01')); assert.equal(d.cur, 3, 'PC was off for both days'); assert.equal(starts(), ',,2027-03-09'); Plan.setStart(d, 1, '2027-02-01', '2027-04-01'); assert.equal(d.cur, 1); assert(!Plan.due(d, '2027-04-01'), "doesn't flip back"); Plan.setStart(d, 1, '', '2027-04-01'); assert.equal(d.cur, 0);
    assert.deepEqual(['2027-01-04', '2027-01-10', '2027-01-11', '2027-03-15', '2026-12-01'].map((x) => Plan.weekOf('2027-01-04', x)), [1, 1, 2, 11, 1]); assert.equal(Plan.addDays('2027-01-04', 56), '2027-03-01'); assert.equal(Plan.addDays('2028-02-28', 2), '2028-03-01');
    const old = clean({ splits: [{ id: 1, name: 'A', a: { goal: 'strength' }, week: [] }, { id: 2, name: 'B', start: '2027-99-99', week: [] }], cur: 1, started: '2026-12-20', made: 3 }); assert.deepEqual(old.splits.map((x) => x.start), ['2026-12-20', '']); assert.equal(old.splits[0].a.goal, undefined); assert.equal(old.started, undefined);
});
