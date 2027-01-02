// The Workouts page: all your splits, the questions, and one split's week. plan.js does the thinking.
// data is what's saved on this PC. ui is only what you're looking at right now.
const Workouts = (() => {
    const { MUSCLES, PLANS, DAYS, PER_SET, FIRST, RANGE, MOST, BUDGET, num, signed } = Plan;
    let data = { splits: [], cur: 0, started: '', made: 1 };
    const ui = { screen: 'list', open: 0, day: 0, a: FIRST, redo: false, last: null, start: {}, from: '' };

    // Makes a piece of the page: h('button', { className, onclick }, ...what goes inside)
    function h(tag, more = {}, ...kids) {
        const n = document.createElement(tag);
        for (const [k, v] of Object.entries(more)) if (k in n && k !== 'list') n[k] = v; else n.setAttribute(k, v);
        n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
        return n;
    }
    const btn = (text, onclick, className = '', more = {}) => h('button', { type: 'button', textContent: text, onclick, className, ...more });
    const svg = (tag, more, ...kids) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(more)) n.setAttribute(k, v); n.append(...kids); return n; };

    const keyOf = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    const current = () => data.splits.find((p) => p.id === data.cur);
    const opened = () => data.splits.find((p) => p.id === ui.open);
    // Week 1 is the first 7 days from when you switched to it.
    function weekNumber() {
        const [y, m, d] = data.started.split('-').map(Number), now = new Date();
        return y ? Math.max(1, Math.floor(Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(y, m - 1, d)) / 864e5) / 7) + 1) : 1;
    }
    async function save() { const r = await run('saveWorkouts', data, 'w-error'); return r; }
    function changed() { save(); draw(); drawHome(); }
    const about = (p) => { const n = p.week.filter(Boolean).length; return `${p.a.goal === 'size' ? 'Size' : 'Strength'}, ${n} day${n === 1 ? '' : 's'} a week, ${p.a.weeks} weeks`; };
    const nameOf = (x) => x.name.trim() || 'Unnamed';

    function drawHome() {
        const p = current(), d = p && p.week[new Date().getDay()];
        $('home-workouts').textContent = !p ? 'Make a split' : d ? nameOf(d) : 'Rest day';
        $('home-workouts').title = $('home-workouts').textContent;
    }
    function show(screen, more = {}) { Object.assign(ui, { screen, last: null }, more); draw(); $('page-workouts').scrollTop = 0; }
    const openSplit = (p, day = new Date().getDay()) => show('week', { open: p.id, day, start: Plan.qpOf(p.week), from: '' });
    function use(id) { data.cur = id; data.started = keyOf(new Date()); changed(); }

    // Redraws whatever screen is open, and puts the keyboard back on the button you just pressed.
    function draw() {
        if (ui.screen === 'week' && !opened()) ui.screen = 'list';
        const at = document.activeElement, was = at && $('w-body').contains(at) && (at.getAttribute('aria-label') || at.textContent);
        $('w-title').textContent = { list: 'Workouts', form: ui.redo ? 'Change answers' : 'New split', week: 'Edit split' }[ui.screen];
        $('w-back').hidden = ui.screen === 'list';
        $('w-body').replaceChildren(...{ list: drawList, form: drawForm, week: drawWeek }[ui.screen]().filter(Boolean));
        const again = was && [...$('w-body').querySelectorAll('button, input')].find((x) => (x.getAttribute('aria-label') || x.textContent) === was);
        if (again && !again.disabled) again.focus({ preventScroll: true });
    }

    // ---- All your splits ----
    function drawList() {
        const p = current(), rest = data.splits.filter((x) => x !== p), out = [];
        if (p) {
            const n = p.a.weeks, at = weekNumber(), over = at > n, each = 1000 / n, d = p.week[new Date().getDay()];
            const ring = svg('svg', { viewBox: '0 0 270 270', 'aria-hidden': 'true' }, ...Array.from({ length: n }, (_, i) => svg('circle', { cx: 135, cy: 135, r: 118, pathLength: 1000, 'stroke-dasharray': `${each - 16} ${1000 - each + 16}`, 'stroke-dashoffset': -(i * each + 8), class: i + 1 < at ? 'past' : i + 1 === at ? 'now' : '' })));
            out.push(h('section', { className: 'w-now' },
                h('div', { className: 'w-ring' }, ring, h('p', {}, h('span', { textContent: 'Week' }), h('b', { textContent: `${Math.min(at, n)}/${n}` }))),
                h('div', { className: 'w-grow' }, h('p', { className: 'w-pale', textContent: 'Using now' }), h('h2', { textContent: nameOf(p) }), h('p', { className: 'w-pale', textContent: about(p) }), h('p', { textContent: d ? `Today: ${nameOf(d)}` : 'Today: rest' }),
                    h('div', { className: 'buttons' }, btn('Open', () => openSplit(p)), over && data.splits.length < 50 && btn('Derive a new one', () => derive(p)), over && btn('Start again from week 1', () => use(p.id)))),
                over && h('p', { className: 'w-over', textContent: `You finished all ${n} weeks. Switch to another split below, derive a new one from this, or start it again.` })));
        }
        out.push(h('div', { className: 'head w-head' }, h('h2', { textContent: p ? 'Your other splits' : 'Your splits' }), h('div', { className: 'w-new' }, h('div', { className: 'buttons' }, btn('Paste a split', paste, '', { title: 'Adds a split you copied as text' }), btn('+ New split', () => show('form', { redo: false, a: FIRST }), 'main')), data.splits.length > 0 && btn('Derive from', chooseParent, '', { title: 'A new split like one you have, with different exercises' }))));
        out.push(h('ul', { className: 'w-list' }, rest.map((x) => h('li', {}, h('div', { className: 'w-grow' }, h('p', { className: 'w-name', textContent: nameOf(x) }), h('p', { className: 'soft', textContent: about(x) })),
            btn('Switch to this', () => use(x.id), '', { 'aria-label': `Switch to ${nameOf(x)}` }), btn('Open', () => openSplit(x), '', { 'aria-label': `Open ${nameOf(x)}` }), btn('Copy', () => copy(x), '', { 'aria-label': `Copy ${nameOf(x)}` }), btn('\u00d7', () => remove(x), 'del', { 'aria-label': `Delete ${nameOf(x)}`, title: 'Delete' })))));
        if (!rest.length) out.push(h('p', { className: 'soft', textContent: p ? 'No other splits yet.' : 'Nothing here yet. Make one, and Hub picks the exercises for you.' }));
        return out;
    }
    function copy(p) { data.splits.push({ ...structuredClone(p), id: data.made++, name: `${p.name.slice(0, 33)} (copy)` }); changed(); }
    // A new split like p, with other exercises in it. The bars then compare the two.
    function derive(p) {
        const others = data.splits.filter((x) => x !== p).flatMap((x) => x.week.flatMap((d) => (d ? d.ex.map((e) => e.n) : []))), base = nameOf(p).replace(/, round \d+$/, '').slice(0, 29);
        let n = 2;
        while (data.splits.some((x) => x.name === `${base}, round ${n}`)) n++;
        const made = { id: data.made++, name: `${base}, round ${n}`, a: structuredClone(p.a), week: Plan.derive(p.week, p.a, others) }, now = new Date().getDay(), first = made.week.findIndex(Boolean);
        data.splits.push(made);
        save(); drawHome();
        openSplit(made, made.week[now] || first < 0 ? now : first);
        Object.assign(ui, { start: Plan.qpOf(p.week), from: nameOf(p) });
        draw();
    }
    function chooseParent() {
        const box = $('w-panel');
        box.replaceChildren(h('div', { className: 'head' }, h('h2', { id: 'w-panel-title', textContent: 'Derive from' }), btn('Cancel', () => box.close(), 'main')),
            h('p', { className: 'soft', textContent: 'Pick a split. Hub makes a new one with the same days and sets, but different exercises for the same muscles. The one you pick stays as it is.' }),
            h('ul', {}, data.splits.map((p) => h('li', {}, h('button', { type: 'button', onclick: () => { box.close(); derive(p); } }, h('span', {}, h('b', { textContent: nameOf(p) }), h('span', { className: 'w-bits', textContent: about(p) })), h('span', { className: 'w-mark', textContent: p.id === data.cur ? 'Using now' : '' }))))));
        box.onpointerdown = (e) => { if (e.target === box && e.clientX < box.getBoundingClientRect().left) box.close(); };
        box.showModal();
    }
    async function remove(p) {
        if (!(await sure(`Delete ${nameOf(p)}?`, 'Its workouts go with it.', 'Delete', 'Keep it'))) return;
        data.splits = data.splits.filter((x) => x !== p);
        if (data.cur === p.id) { data.cur = 0; data.started = ''; }
        changed();
    }
    async function paste() {
        const first = !data.splits.length, r = await run('pasteWorkout', null, 'w-error');
        if (r.error || !r.data) return;
        data = r.data;
        if (first) { data.cur = r.id; data.started = keyOf(new Date()); save(); }
        drawHome();
        openSplit(data.splits.find((p) => p.id === r.id));
    }

    // ---- The questions ----
    const pill = (text, on, onclick, className = '', more = {}) => btn(text, onclick, `w-pick ${className}`, { 'aria-pressed': on, ...more });
    function drawForm() {
        const a = ui.a, set = (more) => { ui.a = { ...ui.a, ...more }; draw(); };
        const fit = Plan.fits(a), takes = fit * a.sets * PER_SET[a.goal], left = BUDGET - a.focus.length, tight = fit < a.ex || takes > a.mins;
        const size = (name, key, by, unit) => { const [low, high] = RANGE[key]; return h('div', { className: 'w-size' }, h('span', { className: 'w-grow', textContent: name }), btn('\u2212', () => set({ [key]: Math.max(low, a[key] - by) }), 'w-step', { 'aria-label': `Less: ${name}`, disabled: a[key] <= low }), h('span', { className: 'w-value', textContent: a[key] + unit }), btn('+', () => set({ [key]: Math.min(high, a[key] + by) }), 'w-step', { 'aria-label': `More: ${name}`, disabled: a[key] >= high })); };
        const care = (m) => {
            const p = a.focus.filter((x) => x === m).length, last = a.focus.lastIndexOf(m);
            return h('div', { className: 'w-size' }, h('span', { className: 'w-grow', textContent: m }), btn('\u2212', () => set({ focus: a.focus.filter((_, i) => i !== last) }), 'w-step', { 'aria-label': `One point less for ${m}`, disabled: !p }),
                h('span', { className: 'w-dots', role: 'img', 'aria-label': `${p} of ${MOST} points` }, [1, 2, 3].map((i) => h('i', { className: i <= p ? 'on' : '' }))), btn('+', () => set({ focus: [...a.focus, m] }), 'w-step', { 'aria-label': `One point more for ${m}`, disabled: p >= MOST || left < 1 }));
        };
        const goal = (key, name, text) => h('button', { type: 'button', className: 'w-pick w-goal', 'aria-pressed': a.goal === key, 'aria-label': name, onclick: () => set({ goal: key }) }, h('b', { textContent: name }), text);
        return [h('div', { className: 'w-two' },
            h('div', { className: 'w-main w-form' },
                h('section', {}, h('h2', { textContent: "What's it for?" }), h('div', { className: 'w-wrap' }, goal('size', 'Size', 'Hypertrophy: bigger muscles'), goal('strength', 'Strength', 'Heavier weight, longer rests'))),
                h('section', {}, h('h2', { textContent: 'How many days a week?' }), h('div', { className: 'w-wrap' }, [2, 3, 4, 5, 6].map((n) => pill(String(n), n === a.days, () => set({ days: n, layout: 0 }), 'w-days', { 'aria-label': `${n} days` }))), h('div', { className: 'w-wrap' }, PLANS[a.days].map(([name], i) => pill(name, i === a.layout, () => set({ layout: i }), 'w-round')))),
                h('section', {}, h('h2', { textContent: 'How big is each workout?' }), size('Most time in the gym', 'mins', 15, ' min'), size('Exercises per workout', 'ex', 1, ''), size('Sets per exercise', 'sets', 1, ''), size('Run it for', 'weeks', 1, ' weeks'),
                    h('p', { className: `w-fit${tight ? ' tight' : ''}`, role: 'status', textContent: fit < a.ex ? `${a.ex} exercises won't fit in ${a.mins} min, so you'd get ${fit}. Add time or drop a set to fit more.` : takes > a.mins ? `Even one exercise takes about ${takes} min.` : `Fits. Each workout takes about ${takes} min.` })),
                h('section', {}, h('div', { className: 'head' }, h('h2', { textContent: 'What do you care about most?' }), h('p', { className: 'w-left', role: 'status', textContent: `${left} of ${BUDGET} focus points left` })), h('p', { className: 'soft', textContent: `Points pull sets away from the muscles you gave none. More points means a bigger share. Up to ${MOST} each.` }), h('div', { className: 'w-cares' }, MUSCLES.map(care)))),
            h('aside', { className: 'w-side' }, h('div', {}, h('h2', { textContent: "What you'd get each week" }), h('p', { className: 'w-small', textContent: 'Quality points (QP): 1 per set for the main muscle, half for muscles that help. The line is 10, a common target.' }), bars(Plan.planQP(a), Plan.planQP({ ...a, focus: [] })),
                btn(ui.redo ? 'Remake this split' : 'Make this split', () => make(Plan.generate(a)), 'main w-wide'),
                ui.redo ? h('p', { className: 'w-small', textContent: 'This replaces the exercises in this split, including ones you changed.' }) : btn('Start blank instead', () => make(Array(7).fill(null)), 'w-wide'))))];
    }
    function make(week) {
        const a = ui.a;
        let p = ui.redo && opened();
        if (p) Object.assign(p, { a, week });
        else {
            p = { id: data.made++, name: `${a.goal === 'size' ? 'Size' : 'Strength'}, ${a.days} days`, a, week };
            data.splits.push(p);
            if (data.splits.length === 1) { data.cur = p.id; data.started = keyOf(new Date()); }
        }
        const now = new Date().getDay(), first = week.findIndex(Boolean);
        save(); drawHome();
        openSplit(p, week[now] || first < 0 ? now : first);
    }
    // One bar per muscle. The last column is the difference from base.
    function bars(q, base) {
        return h('div', { className: 'w-bars' }, MUSCLES.map((m) => {
            const n = q[m] || 0, d = n - (base[m] || 0), fill = h('i', { className: n >= 10 ? 'full' : '' });
            fill.style.width = `${Math.min(100, n * 5)}%`;
            return h('div', { className: 'w-bar' }, h('span', { textContent: m }), h('span', { className: 'w-track' }, fill), h('b', { textContent: num(n) }), h('span', { className: d > 0 ? 'w-gain' : 'w-loss', textContent: d ? signed(d) : '' }));
        }));
    }

    // ---- One split ----
    let from = null;                             // the day you're dragging
    function drawWeek() {
        const p = opened(), w = p.week[ui.day], now = new Date().getDay(), pace = PER_SET[p.a.goal];
        const tiles = p.week.map((d, i) => h('button', { type: 'button', draggable: true, className: `w-day${d ? ' lift' : ''}`, 'aria-pressed': i === ui.day, 'aria-label': `${DAYS[i]}, ${d ? nameOf(d) : 'Rest'}`,
            onclick: () => { ui.day = i; ui.last = null; draw(); }, ondragstart: (e) => { from = i; e.dataTransfer.setData('text/plain', DAYS[i]); }, ondragover: (e) => e.preventDefault(),
            ondrop: (e) => { e.preventDefault(); if (from === null || from === i) return; [p.week[from], p.week[i]] = [p.week[i], p.week[from]]; from = null; ui.day = i; ui.last = null; changed(); } },
        h('small', { textContent: DAYS[i].slice(0, 3) + (i === now ? ', today' : '') }), h('span', { textContent: d ? nameOf(d) : 'Rest' })));
        const setDay = (d) => { p.week[ui.day] = d; ui.last = null; changed(); };
        const main = [h('div', { className: 'w-wrap w-title' }, h('h2', { textContent: DAYS[ui.day] }), w && btn('Make it a rest day', () => restDay(p), 'w-round'))];
        if (!w) main.push(h('p', { className: 'soft', textContent: 'Rest day. Want to lift instead? Start from scratch or copy another day.' }), h('div', { className: 'w-wrap' }, btn('Start from scratch', () => setDay({ name: 'New workout', ex: [] })), p.week.map((d, i) => d && btn(`Copy ${DAYS[i].slice(0, 3)}, ${nameOf(d)}`, () => setDay(structuredClone(d))))));
        else {
            const sets = w.ex.reduce((n, x) => n + x.s, 0), mins = sets * pace;
            main.push(h('div', { className: 'w-wrap' }, typing('Workout name', w.name, 24, 'w-workout', (v) => { w.name = v; tiles[ui.day].lastChild.textContent = nameOf(w); drawHome(); }), h('span', { className: 'soft', textContent: sets ? `${sets} sets, about ${mins} min` : 'Nothing in it yet' })),
                h('ul', { className: 'w-rows' }, w.ex.map((x, i) => row(p, w, x, i))), h('div', { className: 'w-wrap' }, btn('+ Add exercise', () => pick(p, w, null)), p.id === data.cur && ui.day === now && sets > 0 && onToday(nameOf(w), mins)));
        }
        return [h('div', { className: 'w-wrap' }, typing('Split name', p.name, 40, 'w-split', (v) => { p.name = v; }), btn('Change answers', () => show('form', { redo: true, a: p.a })), p.id === data.cur ? h('span', { className: 'w-using', textContent: '\u2713 Using now' }) : btn('Switch to this split', () => use(p.id), 'main')),
            ui.from && h('p', { className: 'w-fit', role: 'status', textContent: `Made from ${ui.from}. Same days and sets, different exercises. Swap anything you don't like, then switch to it when you're ready.` }),
            h('div', { className: 'w-week' }, tiles), h('p', { className: 'w-small', textContent: 'Drag a day onto another to swap them.' }),
            h('div', { className: 'w-two' }, h('section', { className: 'w-main' }, main), h('aside', { className: 'w-side' }, h('h2', { textContent: 'QP per week' }), h('p', { className: 'w-small', textContent: "Quality points: 1 per set for the main muscle, half for muscles that help. The line is 10, a common target. The last column is " + (ui.from ? `the difference from ${ui.from}.` : "what you've changed since opening this split.") }), bars(Plan.qpOf(p.week), ui.start))),
            h('div', { className: 'w-end' }, btn('Delete this split', () => remove(p)))];
    }
    async function restDay(p) {
        const d = p.week[ui.day], i = ui.day;
        if (d.ex.length && !(await sure(`Make ${DAYS[i]} a rest day?`, `${nameOf(d)} and its exercises get deleted from this split.`, 'Make it rest', 'Keep it'))) return;
        p.week[i] = null; ui.last = null; changed();
    }
    // Saves while you type, without redrawing under your cursor.
    const typing = (name, value, maxLength, className, onType) => h('input', { type: 'text', 'aria-label': name, value, maxLength, className, spellcheck: false, autocomplete: 'off', oninput: (e) => { onType(e.target.value); save(); }, onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); } });
    // Changes one exercise, and remembers what it was so its row can show the difference.
    function edit(w, i, more) {
        if (!ui.last || ui.last.w !== w || ui.last.i !== i) ui.last = { w, i, from: w.ex[i] };
        w.ex[i] = { ...w.ex[i], ...more };
        changed();
    }
    const bits = (all) => all.map((c) => h('span', { className: c.d > 0 ? 'w-gain' : 'w-loss', textContent: c.t }));
    function row(p, w, x, i) {
        const diff = ui.last && ui.last.w === w && ui.last.i === i ? Plan.change(ui.last.from, x) : [];
        return h('li', {}, h('div', { className: 'w-what' }, h('p', { className: 'w-name', textContent: x.n }), h('p', { className: 'w-small', textContent: [`${x.m} ${x.s}`, ...x.help.map((m) => `${m} ${num(x.s / 2)}`)].join(', ') + ' QP' }), h('p', { className: 'w-bits', role: 'status' }, bits(diff))),
            h('span', { className: 'w-sets' }, btn('\u2212', () => edit(w, i, { s: x.s - 1 }), 'w-step', { 'aria-label': `One set less of ${x.n}`, disabled: x.s <= 1 }), h('span', { textContent: `${x.s} set${x.s === 1 ? '' : 's'}` }), btn('+', () => edit(w, i, { s: x.s + 1 }), 'w-step', { 'aria-label': `One set more of ${x.n}`, disabled: x.s >= 10 })),
            typing(`Reps for ${x.n}`, x.r, 7, 'w-reps', (v) => { w.ex[i].r = v; }), h('span', { className: 'soft', textContent: 'reps' }),
            btn('Swap', () => pick(p, w, i), '', { 'aria-label': `Swap ${x.n}` }), btn('\u00d7', () => { w.ex.splice(i, 1); ui.last = null; changed(); }, 'del', { 'aria-label': `Delete ${x.n}`, title: 'Delete' }));
    }
    // Writes today's workout into the first blank slot on the Today page, with a timer as long as the workout.
    function onToday(name, mins) {
        if (!today) return null;
        if (today.slots.some((x) => x.text === name)) return h('span', { className: 'w-using', textContent: '\u2713 On your Today page' });
        return btn('Put it on Today', async () => {
            let n = today.slots.findIndex((x) => !x.text.trim());
            if (n < 0) { const r = await run('addSlot', null, 'w-error'); if (r.error) return; n = (await hub.call('today')).today.slots.length - 1; }
            const r = await run('setSlot', { n, text: name, minutes: Math.min(180, mins) }, 'w-error');
            if (r.error) return;
            drawToday((await hub.call('today')).today);
            draw();
        }, 'main');
    }

    // ---- Adding or swapping an exercise ----
    // at: the exercise you're swapping, or null to add new ones.
    function pick(p, w, at) {
        const box = $('w-panel'), old = at === null ? null : w.ex[at], has = (n) => w.ex.some((x) => x.n === n);
        let muscle = old ? old.m : '';
        const entry = (x) => ({ n: x.n, m: x.m, help: x.help || [], kind: x.kind || '', r: Plan.reps(x, p.a.goal) });
        const choose = (x) => {
            if (old) { box.close(); return edit(w, at, entry(x)); }
            if (has(x.n)) w.ex = w.ex.filter((y) => y.n !== x.n); else w.ex.push({ ...entry(x), s: 3 });
            ui.last = null;
            changed(); fill();
        };
        const search = h('input', { type: 'text', 'aria-label': 'Search exercises', placeholder: 'Search, or type your own', maxLength: 60, spellcheck: false, autocomplete: 'off', oninput: () => { muscle = ''; fill(); } });
        const note = h('p', { className: 'soft' }), muscles = h('div', { className: 'w-wrap' }), list = h('ul', {});
        function fill() {
            const q = search.value.trim(), hits = Plan.find(q), own = !!q && !hits.length;
            note.textContent = own ? `"${q}" isn't on the list. Which muscle is it mainly for?` : old ? `Keeps your ${old.s} set${old.s === 1 ? '' : 's'}. Green is QP you'd gain each week, red is QP you'd lose.` : '';
            note.hidden = !note.textContent;
            muscles.replaceChildren(...MUSCLES.map((m) => pill(m, !own && m === muscle, () => { if (own) { if (!has(q)) choose({ n: q, m }); if (!old) { search.value = ''; fill(); } } else { muscle = muscle === m ? '' : m; fill(); list.scrollTop = 0; } }, 'w-round')));
            let all = hits.filter((x) => !muscle || x.m === muscle || x.help.includes(muscle));
            if (old) all = all.filter((x) => !has(x.n)).sort((x, y) => (y.m === muscle) - (x.m === muscle));
            const top = list.scrollTop;
            list.replaceChildren(...all.map((x) => {
                const c = old ? Plan.change(old, { ...x, s: old.s }) : null, on = !old && has(x.n);
                return h('li', {}, h('button', { type: 'button', 'aria-pressed': on, onclick: () => choose(x) }, h('span', {}, h('b', { textContent: x.n }), h('span', { className: 'w-bits' }, c && c.length ? bits(c) : c ? 'Same QP' : [x.m, ...x.help].join(', '))), h('span', { className: 'w-mark', textContent: old ? 'Swap' : on ? '\u2713 Added' : '+ Add' })));
            }));
            list.scrollTop = top;
        }
        box.replaceChildren(h('div', { className: 'head' }, h('h2', { id: 'w-panel-title', textContent: old ? `Swap ${old.n}` : `Add to ${nameOf(w)}` }), btn(old ? 'Cancel' : 'Done', () => box.close(), 'main')), search, note, muscles, list);
        fill();
        box.onpointerdown = (e) => { if (e.target === box && e.clientX < box.getBoundingClientRect().left) box.close(); };
        box.showModal();
        search.focus();
    }

    $('w-back').onclick = () => show('list');
    addEventListener('DOMContentLoaded', async () => { data = await hub.call('workouts').catch(() => data); drawHome(); if (!$('page-workouts').hidden) draw(); });
    setInterval(drawHome, 60 * 1000);            // so it changes over at midnight
    return { open: () => show('list'), drawHome };
})();
