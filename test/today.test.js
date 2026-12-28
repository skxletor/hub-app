const { test } = require('node:test'); const assert = require('node:assert'); const fs = require('fs'), os = require('os'), path = require('path');
const todo = require('../lib/todo'), calendar = require('../lib/calendar'), { Today } = require('../lib/today'), { match, cut, blockedWindows } = require('../lib/blocker');
const NOTE = fs.readFileSync(path.join(__dirname, 'todo.md'), 'utf8');
test('reads headings, bullets and notes, and skips the emoji', () => {
    for (const text of [NOTE, NOTE.replace(/^### (.+)$/gm, '**$1**'), NOTE.replace(/^### /gm, ''), NOTE.replace(/\n/g, '\r\n')]) {
        const r = todo.read(text); assert.deepEqual(r.sections, ['Classes', 'Career', 'Rocket Club', 'Shop', 'Life']); assert.equal(r.tasks.length, 18);
        assert.deepEqual(r.tasks.find((t) => /subscale/.test(t.text)).notes, ['make it thicker']); assert(!r.tasks.some((t) => t.section === 'Classes'));
    }
});
test('crossing out changes one task only, and undo puts back the exact file', () => {
    for (const text of [NOTE, NOTE.replace(/\n/g, '\r\n'), NOTE.replace(/^- /gm, '- [ ] ')]) for (const t of todo.read(text).tasks) {
        const x = todo.cross(text, t.key, true); const changed = x.split('\n').filter((l, i) => l !== text.split('\n')[i]).length; assert.equal(changed, 1 + t.notes.length, t.text);
        assert.equal(todo.read(x).tasks.filter((y) => y.done).length, 1); assert.equal(todo.cross(x, t.key, false), text); assert.equal(todo.cross(x, t.key, true), null);
    }
});
const D = (d, h = 0, m = 0) => +new Date(2027, 0, d, h, m);
const ics = (extra = '') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTIMEZONE\r\nTZID:America/New_York\r\nBEGIN:STANDARD\r\nDTSTART:20071104T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU\r\nTZOFFSETFROM:-0400\r\nTZOFFSETTO:-0500\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:20070311T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n${[
    ['gym', 'Gym', 'DTSTART;TZID=America/New_York:20260810T093000', 'DTEND;TZID=America/New_York:20260810T103000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR\r\nEXDATE;TZID=America/New_York:20270113T093000'],
    ['pay', 'Pay rent', 'DTSTART;VALUE=DATE:20260901', 'DTEND;VALUE=DATE:20260902', 'RRULE:FREQ=MONTHLY\r\nTRANSP:TRANSPARENT'], ['dyn', 'Dynamics test 1', 'DTSTART;TZID=America/New_York:20270114T110000', 'DTEND;TZID=America/New_York:20270114T121500', ''],
    ['app', 'Apply for summer internship', 'DTSTART;VALUE=DATE:20270115', 'DTEND;VALUE=DATE:20270116', 'TRANSP:TRANSPARENT'], ['first', 'first day of classes', 'DTSTART;VALUE=DATE:20270111', 'DTEND;VALUE=DATE:20270112', ''],
].map(([id, title, s, e, more]) => `BEGIN:VEVENT\r\nUID:${id}\r\nSUMMARY:${title}\r\n${s}\r\n${e}\r\n${more ? more + '\r\n' : ''}END:VEVENT\r\n`).join('')}BEGIN:VEVENT\r\nUID:gym\r\nSUMMARY:Gym (late)\r\nRECURRENCE-ID;TZID=America/New_York:20270111T093000\r\nDTSTART;TZID=America/New_York:20270111T200000\r\nDTEND;TZID=America/New_York:20270111T210000\r\nEND:VEVENT\r\n${extra}END:VCALENDAR\r\n`;
const events = (from = 10, to = 26) => calendar.events(ics(), new Date(D(from)), new Date(D(to)));
test('calendar: repeats, skipped days, moved days, deadlines', () => {
    const e = events(); const gym = e.filter((x) => /Gym/.test(x.title)).map((x) => new Date(x.start).toString().slice(0, 21)); assert.deepEqual(gym.slice(0, 3), ['Mon Jan 11 2027 20:00', 'Fri Jan 15 2027 09:30', 'Mon Jan 18 2027 09:30']);
    assert.deepEqual(e.filter(calendar.isDeadline).map((x) => x.title), ['Dynamics test 1', 'Apply for summer internship']); assert(calendar.events(ics(), new Date(D(1)), new Date(D(3))).some((x) => x.title === 'Pay rent' && x.start === D(1)));
    assert.equal(calendar.freeMinutes(e, D(15, 9), D(15, 12)), 120); assert.equal(calendar.address('http://x.com/a.ics'), ''); assert(calendar.address(' webcal://x.com/a.ics ').startsWith('https://'));
});
function setup({ events: list = [], sizes, memory = {} } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'today-')), note = dir + '/Todo.md'; fs.writeFileSync(note, NOTE); let clock = D(11, 9); const asked = [];
    const claude = { sizeUp: async (t, past) => { asked.push([t, past]); if (sizes) throw Object.assign(new Error(sizes), { why: sizes }); return t.map(() => ({ minutes: 40, step: 'Open it' })); } };
    const b = new Today({ memory: { note, ...memory }, claude, now: () => clock }); return { b, note, asked, at: (t) => { clock = t; }, text: () => fs.readFileSync(note, 'utf8'), ready: async () => { b.setEvents(list); await b.readNote(); await new Promise((r) => setImmediate(r)); } };
}
test('picks come from different sections, deadlines first, unfinished ones carry over', async () => {
    const x = setup(); await x.ready(); const p = x.b.view().picks; assert.equal(p.length, 3); assert.equal(new Set(p.map((y) => y.section)).size, 3); assert(p.every((y) => y.byClaude && y.minutes === 40 && y.step)); assert.equal(x.asked.length, 1);
    await x.b.finish(p[0].key); assert(x.text().includes(`~~${p[0].text}~~`)); assert.equal(x.b.view().picks.length, 3, 'finishing one does not add another'); await x.b.undo(p[0].key); assert.equal(x.text(), NOTE); await x.b.finish(p[0].key, 'worked'); assert.equal(x.text(), NOTE);
    x.at(D(12, 1)); await x.b.readNote(); assert.equal(x.b.view().picks[0].state, 'worked', '1am is still tonight'); x.at(D(12, 9)); await x.b.readNote(); const q = x.b.view().picks; assert.deepEqual(q.slice(0, 2).map((y) => y.key), p.slice(1).map((y) => y.key)); assert(q.every((y) => !y.state));
    const y = setup({ events: events() }); y.at(D(12, 9)); await y.ready(); const v = y.b.view(); assert.deepEqual(v.picks.slice(0, 2).map((z) => [z.text, z.due]), [['Dynamics test 1', 'due in 2 days'], ['Apply to internships', 'due in 3 days']]);
});
test('swap, skip a section, rename and delete in Obsidian, packed days', async () => {
    const x = setup(); await x.ready(); const first = x.b.view().picks[0]; x.b.swap(first.key); assert(!x.b.view().picks.some((p) => p.key === first.key)); x.b.skip('Shop', true); x.b.skip('Life', true); assert(x.b.view().picks.length === 3 && x.b.view().picks.every((p) => !['Life', 'Shop'].includes(p.section)));
    const p = x.b.view().picks.find((y) => y.section === 'Rocket Club'); fs.writeFileSync(x.note, NOTE.replace(p.text, p.text + ' v2')); await x.b.readNote(); assert(x.b.view().picks.some((y) => y.text === p.text + ' v2' && !y.state)); fs.writeFileSync(x.note, NOTE.split('\n').filter((l) => !l.includes(p.text)).join('\n')); await x.b.readNote(); assert.equal(x.b.view().picks.filter((y) => y.state === 'done').length, 1);
    const y = setup({ events: [{ id: 'a', title: 'Lab', start: D(11, 9), end: D(11, 21), repeat: '' }] }); await y.ready(); assert.equal(y.b.view().picks.length, 1);
    fs.rmSync(y.note); await y.b.readNote(); assert.equal(y.b.view().noteProblem, 'gone'); assert.equal(y.b.view().picks.length, 1);
});
test('timer: runs, ends, more time, learns, one at a time', async () => {
    const x = setup(); await x.ready(); const [p, q] = x.b.view().picks; assert(!x.b.start(p.key, 20).error); assert(x.b.start(q.key, 5).error); assert(x.b.running); x.at(D(11, 9, 20)); assert(x.b.timeUp); await x.b.answer('more'); assert(x.b.running); x.at(D(11, 9, 28)); await x.b.answer('done'); assert(x.text().includes(`~~${p.text}~~`)); assert.deepEqual(x.b.memory.past, [{ text: p.text, planned: 20, took: 28, how: 'finished' }]); assert(!x.b.view().timer);
    x.b.start(q.key, 10); await x.b.answer('stop'); assert.equal(x.b.view().picks[1].state, ''); assert(x.b.start(q.key, 999).error);
    const y = setup({ sizes: 'signin' }); await y.ready(); assert.equal(y.b.view().claudeState, 'signin'); assert.equal(y.b.view().picks[0].minutes, 25); await y.b.readNote(); assert.equal(y.asked.length, 1, 'does not keep asking');
});
test('pops up only when it should', async () => {
    const x = setup({ events: [{ id: 'c', title: 'Class', start: D(11, 13), end: D(11, 14), repeat: 'WEEKLY' }] }); await x.ready(); const ok = { idle: 5, activeFor: 10 * 60000 }, yes = (o = {}) => x.b.shouldPopUp({ ...ok, ...o });
    assert(yes()); assert(!yes({ idle: 100 })); assert(!yes({ activeFor: 1000 })); x.b.poppedUp(); assert(!yes()); x.at(D(11, 10, 1)); assert(yes()); x.at(D(11, 13, 30)); assert(!yes(), 'in class'); x.at(D(11, 23)); assert(!yes(), 'late'); x.at(D(11, 15)); assert(yes()); x.b.closedPopUp(); x.b.closedPopUp(); assert(yes()); x.b.closedPopUp(); assert(!yes(), 'closed 3 times');
});
test('blocks the right windows', () => {
    const lists = { sites: ['YouTube', 'Instagram', 'TikTok', 'Reddit', 'X', 'Netflix', 'Twitch', 'Disney+', 'Discord', 'LinkedIn'], apps: ['Steam', 'Discord', 'RobloxPlayer', 'Minecraft', 'Rocket League', 'Apex Legends'] }, m = (app, title, a) => match({ app, title }, lists, a);
    for (const [app, title, want] of [['opera', 'Instagram • Messages - Opera', 'Instagram'], ['opera', 'Goodbye! + more - YouTube - Opera', 'YouTube'], ['opera', 'Google Calendar - Calendar settings - Opera', ''], ['opera', '(2) Feed | LinkedIn - Opera', 'LinkedIn'], ['chrome', '(3) Cats - YouTube - Google Chrome', 'YouTube'], ['msedge', 'Cats - YouTube and 4 more pages - Personal - Microsoft\u200b Edge', 'YouTube'], ['chrome', 'YouTube - Google Chrome', 'YouTube'], ['firefox', 'Home / X — Mozilla Firefox', 'X'], ['chrome', 'Why is my weld porous? : r/Welding - Google Chrome', 'Reddit'], ['chrome', 'Instagram - Google Chrome', 'Instagram'], ['chrome', 'NASA (@nasa) • Instagram photos and videos - Google Chrome', 'Instagram'], ['chrome', 'Explore - Find your favourite videos on TikTok - Google Chrome', 'TikTok'], ['chrome', 'Discord | #general | Rocket Club - Google Chrome', 'Discord'], ['Discord', '#general | Rocket Club - Discord', 'Discord'], ['javaw', 'Minecraft 1.21', 'Minecraft'], ['r5apex', 'Apex Legends', 'Apex Legends'], ['RocketLeague', '', 'Rocket League'], ['RobloxPlayerBeta', 'Roblox', 'RobloxPlayer'], ['steamwebhelper', 'Steam', 'Steam'],
        ['RobloxStudioBeta', 'My Game - Roblox Studio', ''], ['chrome', 'lofi | YouTube Music - Google Chrome', ''], ['chrome', 'youtube steam tables - Google Search - Google Chrome', ''], ['chrome', 'Thermodynamics - Canvas - Google Chrome', ''], ['Obsidian', 'Minecraft ideas - Vault - Obsidian', ''], ['SLDWORKS', 'SOLIDWORKS - [steam nozzle]', ''], ['chrome', 'Steam tables - Google Chrome', ''], ['Code', 'youtube.js - Visual Studio Code', '']]) assert.equal(m(app, title), want, title);
    assert.equal(m('chrome', 'Cats - YouTube - Google Chrome', ['YouTube']), '');
});
test('covers blocked windows wherever they show, but not what is on top of them', () => {
    const lists = { sites: ['YouTube'], apps: ['Steam'] }, w = (id, app, title, x, y, width, height, more) => ({ id, app, title, x, y, width, height, front: false, ghost: false, ...more });
    const desktop = w(9, 'explorer', 'Program Manager', 0, 0, 1920, 1080), yt = w(1, 'opera', 'Cats - YouTube - Opera', 100, 100, 800, 600), notes = w(2, 'Obsidian', 'Todo - Obsidian', 500, 300, 900, 600), overlay = w(3, 'NVIDIA Overlay', 'NVIDIA GeForce Overlay', 0, 0, 1920, 1080, { ghost: true }), mine = w(4, 'Hub', 'Hub', 100, 200, 800, 500);
    const go = (l) => blockedWindows(l, lists, [], [4]);
    assert.equal(go([{ ...yt, front: true }, desktop]).length, 1); const r = go([yt, { ...desktop, front: true }]); assert.equal(r.length, 1, 'clicking the desktop changes nothing'); assert.deepEqual(r[0].tops, []);
    assert.deepEqual(go([overlay, mine, notes, yt, desktop])[0].tops.map((t) => t.id), [2]); assert.deepEqual(go([yt, notes])[0].tops, []); assert.equal(go([yt, w(5, 'steam', 'Steam', 0, 0, 900, 700)]).length, 2);
    const area = (l) => l.reduce((n, b) => n + b.width * b.height, 0), box = { x: 0, y: 0, width: 100, height: 100 }; assert.deepEqual(cut(box, []), [box]); assert.deepEqual(cut(box, [{ x: -5, y: -5, width: 200, height: 200 }]), []); assert.equal(area(cut(box, [{ x: 25, y: 25, width: 50, height: 50 }])), 7500); assert.equal(area(cut(box, [{ x: 0, y: 0, width: 60, height: 60 }, { x: 40, y: 40, width: 60, height: 60 }])), 10000 - 3600 - 3600 + 400); assert.deepEqual(cut(box, [{ x: 100, y: 0, width: 50, height: 50 }]), [box]);
});
