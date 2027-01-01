const { test } = require('node:test'); const assert = require('node:assert');
const { Today } = require('../lib/today'), progress = require('../lib/progress'), { match, cut, blockedWindows } = require('../lib/blocker');
const D = (d, h = 0, m = 0) => +new Date(2027, 0, d, h, m);          // January 11, 2027 is a Monday
function setup(memory = {}, start = D(11, 9)) { let clock = start; const b = new Today({ memory, now: () => clock }); return { b, m: memory, at: (t) => { clock = t; } }; }
test('three blank slots, filled in by hand, blank again the next day', () => {
    const x = setup(), text = () => x.b.view().slots.map((s) => s.text).join(); assert.deepEqual(x.b.view().slots, Array(3).fill({ text: '', minutes: 25, done: false, youtube: false, on: false }));
    x.b.setSlot(0, { text: 'new\n split', minutes: '15' }); x.b.setSlot(2, { text: 'x'.repeat(500) }); assert.deepEqual(x.b.view().slots[0], { text: 'new split', minutes: 15, done: false, youtube: false, on: false }); assert.equal(x.b.slot(2).text.length, 200);
    for (const bad of [0, 181, '', 'abc', null, NaN]) assert(x.b.setSlot(0, { minutes: bad }).error, String(bad)); assert.equal(x.b.slot(0).minutes, 15); assert.deepEqual(x.b.setSlot(7, { text: 'a' }), {});
    x.at(D(12, 1)); x.b.roll(); assert(/new split/.test(text()), '1am is still tonight'); x.at(D(12, 5)); x.b.roll(); assert.equal(text(), ',,'); assert.equal(x.b.view().slots.length, 3);
});
test('timer: one at a time, ends, more time, stopping early counts nothing', () => {
    const x = setup(); assert(x.b.start(0).error, 'blank'); x.b.setSlot(0, { text: 'A', minutes: 20 }); x.b.setSlot(1, { text: 'B' }); assert(!x.b.start(0).error); assert(x.b.start(1).error); x.b.setSlot(0, { text: 'changed' }); assert.equal(x.b.slot(0).text, 'A', 'locked while it runs');
    x.at(D(11, 9, 5)); x.b.answer('worked'); assert(x.b.running, 'no early way out'); x.at(D(11, 9, 20)); assert(x.b.timeUp); x.b.answer('more'); assert(x.b.running); x.at(D(11, 9, 28)); x.b.answer('done'); assert.deepEqual(x.b.score(), { today: 28, total: 28, streak: 1 }); assert(x.b.slot(0).done); assert(x.b.start(0).error);
    x.b.start(1); x.at(D(11, 9, 50)); x.b.answer('stop'); assert.equal(x.b.score().today, 28); assert(!x.b.slot(1).done);
    x.b.start(1); x.at(D(11, 11)); x.b.answer('worked'); assert.equal(x.b.score().today, 53); assert(!x.b.slot(1).done, 'still open'); assert.deepEqual(x.m.days['2027-01-11'].list.map((l) => [l.text, l.min, l.how]), [['A', 28, 'done'], ['B', 25, 'worked']]);
});
test('pausing stops the clock but not the blocking', () => {
    const x = setup(); x.b.setSlot(0, { text: 'A', minutes: 30 }); x.b.start(0); x.at(D(11, 9, 10)); x.b.pause(true); x.b.pause(true); x.at(D(11, 11)); assert(x.b.running && !x.b.timeUp); x.b.pause(false); assert.equal(x.m.timer.ends, D(11, 11, 20)); x.at(D(11, 11, 15)); x.b.pause(true); x.at(D(11, 12)); x.b.answer('done'); assert.equal(x.b.score().today, 25);
});
test('a timer across 4am finishes first and counts for the day it started', () => {
    const x = setup({}, D(12, 3, 50)); x.b.setSlot(1, { text: 'Late', minutes: 30 }); x.b.start(1); x.at(D(12, 4, 30)); x.b.roll(); assert.equal(x.b.slot(1).text, 'Late'); x.b.answer('done'); assert.equal(x.m.days['2027-01-11'].done, 1); assert(!x.m.days['2027-01-12']); assert.equal(x.b.slot(1).text, ''); assert.equal(x.b.score().streak, 1);
});
test('more slots, up to 12, and back to 3 the next day', () => {
    const x = setup(); x.b.add(); assert.equal(x.b.view().slots.length, 4); x.b.add(); assert.equal(x.b.view().slots.length, 4, 'the blank one does'); x.b.setSlot(3, { text: 'D', minutes: 5 }); x.b.start(3); x.b.add(); assert.equal(x.b.view().slots.length, 5, 'fine during a timer'); x.at(D(11, 9, 5)); x.b.answer('done'); assert(x.b.slot(3).done); assert.equal(x.b.score().streak, 1);
    for (let i = 4; i < 12; i++) { x.b.setSlot(i, { text: 'T' + i }); if (i < 11) assert(!x.b.add().error); } assert.equal(x.b.view().slots.length, 12); assert(x.b.add().error); x.at(D(12, 9)); x.b.roll(); assert.equal(x.b.view().slots.length, 3);
});
test('under a minute counts for nothing', () => {
    const x = setup(), S = 1000, go = (n, ms, how = 'done', min = 25) => { const t = D(11, 9 + n); x.at(t); if (n > 2) x.b.add(); x.b.setSlot(n, { text: 'T' + n, minutes: min }); x.b.start(n); x.at(t + ms); x.b.answer(how); };
    go(0, 59 * S); assert(x.b.slot(0).done, 'still crossed off'); assert.deepEqual(x.b.score(), { today: 0, total: 0, streak: 0 }); assert.deepEqual(x.m.days, {}, 'not on the calendar');
    const t = D(11, 10); x.at(t); x.b.setSlot(1, { text: 'B' }); x.b.start(1); x.at(t + 40 * S); x.b.pause(true); x.at(t + 3600 * S); x.b.answer('done'); assert.deepEqual(x.m.days, {}, 'a long pause is not work');
    go(2, 60 * S, 'done', 1); assert.deepEqual(x.b.score(), { today: 1, total: 1, streak: 1 }, 'a full minute counts'); go(3, 30 * S); assert.deepEqual(x.b.score(), { today: 1, total: 1, streak: 1 });
});
test('YouTube stays open only for the thing that needs it', () => {
    const x = setup(), yt = () => x.b.blocked.sites.includes('YouTube'); x.b.setSlot(0, { text: 'Fixture', minutes: 20 }); x.b.setSlot(1, { text: 'Email' }); assert(x.b.view().youtube); x.b.setSlot(0, { youtube: true }); assert(yt(), 'not until its timer starts'); x.b.start(0); assert(!yt()); assert(x.b.blocked.sites.includes('Instagram') && x.b.blocked.apps.includes('Steam')); assert(x.m.sites.includes('YouTube'), 'your list is untouched');
    x.at(D(11, 9, 5)); x.b.pause(true); assert(!yt()); x.b.pause(false); x.at(D(11, 9, 25)); x.b.answer('more'); assert(!yt()); x.b.answer('done'); assert(yt()); x.b.start(1); x.b.setSlot(1, { youtube: true }); assert(yt(), 'no way out once it has started'); x.b.answer('stop'); assert(!x.b.slot(1).youtube);
    x.b.setSlot(1, { youtube: true }); x.b.setSlot(1, { text: '' }); x.b.setSlot(1, { text: 'New thing' }); assert(!x.b.slot(1).youtube, 'emptied, so it starts over'); x.b.setSlot(1, { youtube: true }); x.at(D(12, 9)); x.b.roll(); assert(x.b.view().slots.every((s) => !s.youtube)); x.m.sites = ['Reddit']; assert(!x.b.view().youtube); x.m.sites = ['youtube.com']; assert(x.b.view().youtube); x.m.block = false; assert(!x.b.view().youtube);
    const old = setup({ slots: [{ text: 'A', minutes: 25, done: false }], slotsDay: '2027-01-11' }); assert.equal(old.b.view().slots[0].youtube, false, 'from before 1.9');
    const m = (title, youtube) => match({ app: 'opera', title }, { sites: ['Instagram', 'Reddit'], apps: [], youtube }); assert.equal(m('Instagram jig build - YouTube - Opera', true), ''); assert.equal(m('YouTube jigs : r/Welding - Opera', true), 'Reddit'); assert.equal(m('Instagram - Opera', true), 'Instagram');
});
test('deleting rows', () => {
    const x = setup(), text = () => x.b.view().slots.map((s) => s.text).join(); for (const [i, t] of ['A', 'B', 'C', 'D'].entries()) { if (i > 2) x.b.add(); x.b.setSlot(i, { text: t }); }
    x.b.start(2); x.b.remove(2); assert.equal(text(), 'A,B,C,D', 'not while its timer runs'); x.b.remove(0); assert.equal(text(), 'B,C,D'); assert.equal(x.m.timer.slot, 1); assert(x.b.view().slots[1].on); x.at(D(11, 9, 10)); x.b.answer('done'); assert(x.b.slot(1).done && !x.b.slot(0).done && !x.b.slot(2).done, 'the right row gets crossed off');
    x.b.remove(1); assert.equal(text(), 'B,D,'); assert.deepEqual(x.b.score(), { today: 10, total: 10, streak: 1 }, 'the time and streak stay'); x.b.remove(9); x.b.remove(NaN); assert.equal(text(), 'B,D,');
});
test('streak: one finished task a day, weekends free', () => {
    const y = { done: 1, list: [] }, no = { done: 0, list: [{ min: 300, how: 'worked' }] }, step = { done: 0, list: [{ min: 50, how: 'step' }] }, st = (d, t = '2027-01-11') => progress.streak(d, t);
    assert.equal(st({}), 0); assert.equal(st({ '2027-01-10': no }), 0, 'hours without finishing anything'); assert.equal(st({ '2027-01-10': step }), 1, 'a step from before 1.8'); assert.equal(st({ '2027-01-08': y }), 1, 'weekend off'); assert.equal(st({ '2027-01-11': y, '2027-01-08': y, '2027-01-07': y }), 3); assert.equal(st({ '2027-01-11': y, '2027-01-10': y, '2027-01-08': y }), 3, 'working a weekend counts');
    assert.equal(st({ '2027-01-11': y, '2027-01-07': y }), 2, 'one weekday missed'); assert.equal(st({ '2027-01-11': y, '2027-01-06': y }), 1, 'two missed'); assert.equal(st({ '2027-01-07': y }, '2027-01-12'), 0);
});
test('asks once a day and never again', () => {
    const x = setup(), yes = (o) => x.b.shouldAsk({ idle: 1, activeFor: 15000, ...o }); assert(yes()); assert(!yes({ activeFor: 2000 })); assert(!yes({ idle: 9999 })); x.b.asked(); for (let h = 9; h < 24; h++) { x.at(D(11, h)); assert(!yes()); } x.at(D(12, 1)); assert(!yes()); x.at(D(12, 4, 30)); x.b.roll(); assert(!yes(), 'before 5am');
    x.at(D(12, 8)); assert(yes()); x.b.setSlot(0, { text: 'already typed' }); assert(!yes()); x.b.setSlot(0, { text: '' }); x.m.greet = false; assert(!yes());
});
test('updating from 1.7 keeps the time log and lists, drops the rest, and saves a running timer', () => {
    const old = () => ({ note: 'C:/v/Todo.md', ics: 'locked', perDay: 3, kinds: { a: 1 }, ideas: {}, pages: { a: { mine: 'hi' } }, goal: 60, greeted: '2027-1-11', greet: true, block: false, sites: ['YouTube'], apps: ['Steam'], muted: [], day: { name: '2027-1-11', picks: [] }, timer: null, days: { '2027-01-10': { done: 0, list: [{ at: 1, min: 50, text: 'exam', section: 'Calendar', how: 'step' }] } } });
    let x = setup(old()); assert.deepEqual(Object.keys(x.m).sort(), ['apps', 'block', 'days', 'greet', 'greeted', 'muted', 'sites', 'slots', 'slotsDay', 'timer']); assert.deepEqual(x.b.score(), { today: 0, total: 50, streak: 1 }); assert.equal(x.m.block, false); assert.deepEqual(x.m.sites, ['YouTube']); assert(x.b.view().slots.every((s) => !s.text));
    x = setup({ ...old(), timer: { key: 'Life\nfoo', text: 'foo', section: 'Life', minutes: 15, started: D(11, 8, 50), ends: D(11, 9, 5) } }); assert(x.b.running); assert.equal(x.b.view().slots[0].text, 'foo'); x.at(D(11, 9, 5)); x.b.answer('done'); assert.equal(x.b.score().today, 15);
});
test('blocks the right windows', () => {
    const lists = { sites: ['YouTube', 'Instagram', 'TikTok', 'Reddit', 'X', 'Netflix', 'Twitch', 'Disney+', 'Discord', 'LinkedIn'], apps: ['Steam', 'Discord', 'RobloxPlayer', 'Minecraft', 'Rocket League', 'Apex Legends'] }, m = (app, title) => match({ app, title }, lists);
    for (const [app, title, want] of [['opera', 'Instagram • Messages - Opera', 'Instagram'], ['opera', 'Goodbye! + more - YouTube - Opera', 'YouTube'], ['opera', 'Google Calendar - Calendar settings - Opera', ''], ['opera', '(2) Feed | LinkedIn - Opera', 'LinkedIn'], ['chrome', '(3) Cats - YouTube - Google Chrome', 'YouTube'], ['msedge', 'Cats - YouTube and 4 more pages - Personal - Microsoft\u200b Edge', 'YouTube'], ['chrome', 'YouTube - Google Chrome', 'YouTube'], ['firefox', 'Home / X — Mozilla Firefox', 'X'], ['chrome', 'Why is my weld porous? : r/Welding - Google Chrome', 'Reddit'], ['chrome', 'Instagram - Google Chrome', 'Instagram'], ['chrome', 'NASA (@nasa) • Instagram photos and videos - Google Chrome', 'Instagram'], ['chrome', 'Explore - Find your favourite videos on TikTok - Google Chrome', 'TikTok'], ['chrome', 'Discord | #general | Rocket Club - Google Chrome', 'Discord'], ['Discord', '#general | Rocket Club - Discord', 'Discord'], ['javaw', 'Minecraft 1.21', 'Minecraft'], ['r5apex', 'Apex Legends', 'Apex Legends'], ['RocketLeague', '', 'Rocket League'], ['RobloxPlayerBeta', 'Roblox', 'RobloxPlayer'], ['steamwebhelper', 'Steam', 'Steam'],
        ['RobloxStudioBeta', 'My Game - Roblox Studio', ''], ['chrome', 'lofi | YouTube Music - Google Chrome', ''], ['chrome', 'youtube steam tables - Google Search - Google Chrome', ''], ['chrome', 'Thermodynamics - Canvas - Google Chrome', ''], ['Obsidian', 'Minecraft ideas - Vault - Obsidian', ''], ['SLDWORKS', 'SOLIDWORKS - [steam nozzle]', ''], ['chrome', 'Steam tables - Google Chrome', ''], ['Code', 'youtube.js - Visual Studio Code', '']]) assert.equal(m(app, title), want, title);
});
test('covers blocked windows wherever they show, but not what is on top of them', () => {
    const lists = { sites: ['YouTube'], apps: ['Steam'] }, w = (id, app, title, x, y, width, height, more) => ({ id, app, title, x, y, width, height, front: false, ghost: false, ...more });
    const desktop = w(9, 'explorer', 'Program Manager', 0, 0, 1920, 1080), yt = w(1, 'opera', 'Cats - YouTube - Opera', 100, 100, 800, 600), notes = w(2, 'Obsidian', 'Todo - Obsidian', 500, 300, 900, 600), overlay = w(3, 'NVIDIA Overlay', 'NVIDIA GeForce Overlay', 0, 0, 1920, 1080, { ghost: true }), mine = w(4, 'Hub', 'Hub', 100, 200, 800, 500);
    const go = (l) => blockedWindows(l, lists, [4]);
    assert.equal(go([{ ...yt, front: true }, desktop]).length, 1); const r = go([yt, { ...desktop, front: true }]); assert.equal(r.length, 1, 'clicking the desktop changes nothing'); assert.deepEqual(r[0].tops, []);
    assert.deepEqual(go([overlay, mine, notes, yt, desktop])[0].tops.map((t) => t.id), [2]); assert.deepEqual(go([yt, notes])[0].tops, []); assert.equal(go([yt, w(5, 'steam', 'Steam', 0, 0, 900, 700)]).length, 2);
    const area = (l) => l.reduce((n, b) => n + b.width * b.height, 0), box = { x: 0, y: 0, width: 100, height: 100 }; assert.deepEqual(cut(box, []), [box]); assert.deepEqual(cut(box, [{ x: -5, y: -5, width: 200, height: 200 }]), []); assert.equal(area(cut(box, [{ x: 25, y: 25, width: 50, height: 50 }])), 7500); assert.equal(area(cut(box, [{ x: 0, y: 0, width: 60, height: 60 }, { x: 40, y: 40, width: 60, height: 60 }])), 10000 - 3600 - 3600 + 400); assert.deepEqual(cut(box, [{ x: 100, y: 0, width: 50, height: 50 }]), [box]);
});
