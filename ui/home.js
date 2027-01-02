// The home page: the logo, with a feature on each spoke. The middle is the timer:
// the time of day until you've written something, then a slice for each thing, and the
// countdown once you start one.
for (const id of ['today', 'progress', 'workouts', 'files', 'settings']) $(`to-${id}`).onclick = () => go(id);

// One slice of the ring per thing, clockwise from the top. Clicking one puts it in the middle.
let picked = null;                               // the slice you clicked, or null for the first one that's left
function drawSlices(filled, now) {
    const each = 300 / filled.length, gap = filled.length > 1 ? 10 : 0, all = $('slices');
    while (all.children.length > filled.length) all.lastChild.remove();
    while (all.children.length < filled.length) {
        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        for (const [k, v] of Object.entries({ cx: 135, cy: 135, r: 122, pathLength: 300, role: 'button', tabindex: 0 })) c.setAttribute(k, v);
        c.append(document.createElementNS('http://www.w3.org/2000/svg', 'title'));
        c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.onclick(); } };
        all.append(c);
    }
    filled.forEach((x, i) => {
        const c = all.children[i];
        c.setAttribute('stroke-dasharray', `${each - gap} ${300 - each + gap}`);
        c.setAttribute('stroke-dashoffset', -(i * each + gap / 2));
        c.setAttribute('class', `${x.done ? 'done' : ''} ${x === now ? 'now' : ''}`);
        c.setAttribute('aria-pressed', x === now);
        c.setAttribute('aria-label', c.firstChild.textContent = `${x.text}, ${x.done ? 'done' : `${x.minutes} min`}`);
        c.onclick = () => { picked = { n: x.n, done: x.done, text: x.text }; drawHome(); };
    });
}
let act = null, more = null;                     // what the middle's two buttons do
function center({ name = '', step = '', big = '', button = '', other = '', look = '' }, onGo, onMore) {
    $('center').className = look;
    $('slices').toggleAttribute('hidden', !look.startsWith('sliced'));
    $('c-clock').hidden = look !== 'clock';
    $('c-name').textContent = name; $('c-name').hidden = !name;
    $('c-step').textContent = step;
    $('c-big').textContent = big;
    $('c-go').textContent = button; $('c-go').hidden = !button;
    $('c-more').textContent = other; $('c-more').hidden = !other;
    act = onGo; more = onMore;
}
// Finishing something: the ring fills up, the countdown turns into a checkmark, and then it's
// on to whatever's next. Everything else on the page keeps updating meanwhile.
let holding = false, doneTimers = [];
function holdHome(on) { holding = on; for (const x of doneTimers) clearTimeout(x); doneTimers = []; if (!on) drawHome(); }
function showDone(text) {
    holdHome(true);
    go('home');
    const big = $('c-big').textContent, later = (ms, fn) => doneTimers.push(setTimeout(fn, ms));
    center({ look: 'on finishing', name: text, big: /\d/.test(big) ? big : '0:00' });
    $('c-error').textContent = '';
    $('center').getBoundingClientRect();         // the ring starts from where it was, not from full
    $('ring-left').style.strokeDashoffset = 0;
    later(550, () => {
        $('center').classList.add('finished');
        $('c-step').textContent = 'Done';
        const b = $('center').getBoundingClientRect();
        confetti({ from: [[(b.x + b.width / 2) / innerWidth, (b.y + b.height / 2) / innerHeight]] });
    });
    later(2900, () => { holdHome(false); $('center').classList.add('next'); });
}
function drawHome() {
    const t = s.today, c = s.copies, toToday = () => go('today');
    $('home-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    $('home-files').textContent = $('running').hidden ? 'Set it up' : s.state === 'on' && !s.paused && c && c.state === 'working' && c.left ? `Copying, ${c.left} left` : describe()[0];
    Workouts.drawHome();
    if (!t) { $('home-today').textContent = "Couldn't start"; $('home-progress').textContent = ''; return center({ name: 'Hub' }); }
    const filled = t.slots.map((x, n) => ({ ...x, n })).filter((x) => x.text.trim()), left = filled.filter((x) => !x.done).length, timer = t.timer, n = t.score.streak;
    $('home-today').textContent = !filled.length ? 'Nothing yet' : left ? `${left} thing${left === 1 ? '' : 's'} left` : 'All done';
    $('home-progress').textContent = n ? `${n} day streak` : 'No streak yet';
    if (holding && !(timer && doneTimers.length)) return;       // a new timer started already, so skip the rest
    if (holding) return holdHome(false);
    if (timer) picked = null;                    // afterwards it goes to the next one that's left
    if (timer && timer.up) center({ look: 'on up', name: timer.text, big: "Time's up", button: 'Finished it', other: 'Something else' }, () => finish('c-error'), toToday);
    else if (timer) center({ look: timer.paused ? 'on paused' : 'on', name: timer.text, step: timer.paused ? 'Paused, still blocking' : '', button: timer.paused ? 'Keep going' : 'Pause', other: 'Finish or end' }, () => run('pauseTimer', !timer.paused, 'c-error'), toToday);
    else if (!filled.length) { picked = null; center({ look: 'clock' }); tellTime(); }
    else {
        if (picked && (!t.slots[picked.n] || t.slots[picked.n].text !== picked.text || t.slots[picked.n].done !== picked.done)) picked = null;       // it changed since you clicked it
        const x = filled.find((y) => (picked ? y.n === picked.n : !y.done));
        if (!x) center({ look: 'sliced', name: 'All done', step: `${span(t.score.today)} today`, button: 'Add another' }, () => { go('today'); addSlot(true); });
        else if (x.done) center({ look: 'sliced', name: x.text, step: 'Done' });
        else center({ look: 'sliced ready', name: x.text, big: `${x.minutes}:00`, button: 'Start' }, () => run('startSlot', { n: x.n, text: x.text, minutes: x.minutes }, 'c-error'));
        drawSlices(filled, x);
    }
    tickHome();
}
// Runs a few times a second. The ring empties as the time goes.
function tickHome() {
    const timer = today && today.timer;
    if (!timer) return;
    const left = Math.max(0, timer.ends - (timer.paused || Date.now())), whole = Math.max(1, timer.ends - timer.started - (timer.away || 0)), sec = Math.ceil(left / 1000);
    if (!timer.up) $('c-big').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    $('ring-left').style.strokeDashoffset = 100 - Math.min(100, 100 * left / whole);
}
$('c-go').onclick = () => act && act();
$('c-more').onclick = () => more && more();
$('c-name').onclick = $('c-clock').onclick = () => go('today');
// Always 24-hour time, like 13:05. The ring fills up clockwise through the hour, so it's half full at 13:30.
function tellTime() {
    const d = new Date();
    $('c-clock').textContent = [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
    if ($('center').className === 'clock') $('ring-left').style.strokeDashoffset = 100 - (d.getMinutes() * 60 + d.getSeconds()) / 36;
}
setInterval(tellTime, 1000);
