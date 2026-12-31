// The home page: the logo, with a feature on each spoke. The middle is the timer:
// the time of day until you've written 3 things, then a slice for each one, and the
// countdown once you start one.
for (const id of ['today', 'progress', 'files', 'settings']) $(`to-${id}`).onclick = () => go(id);

// One slice of the ring per thing, clockwise from the top. Clicking one puts it in the middle.
let picked = null;                               // the slice you clicked, or null for the first one that's left
const slices = [0, 1, 2].map((n) => {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle'), name = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    for (const [k, v] of Object.entries({ cx: 135, cy: 135, r: 122, pathLength: 300, 'stroke-dasharray': '90 210', 'stroke-dashoffset': -(n * 100 + 5), role: 'button', tabindex: 0 })) c.setAttribute(k, v);
    c.append(name);
    c.onclick = () => { picked = { n, done: s.today.slots[n].done }; drawHome(); };
    c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.onclick(); } };
    $('slices').append(c);
    return { c, name };
});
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
function drawHome() {
    const t = s.today, c = s.copies, toToday = () => go('today');
    $('home-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    $('home-files').textContent = $('running').hidden ? 'Set it up' : s.state === 'on' && !s.paused && c && c.state === 'working' && c.left ? `Copying, ${c.left} left` : describe()[0];
    if (!t) { $('home-today').textContent = "Couldn't start"; $('home-progress').textContent = ''; return center({ name: 'Hub' }); }
    const filled = t.slots.filter((x) => x.text.trim()), left = filled.filter((x) => !x.done).length, timer = t.timer, n = t.score.streak;
    $('home-today').textContent = !filled.length ? 'Nothing yet' : filled.length < 3 ? `${filled.length} of 3 written` : left ? `${left} thing${left === 1 ? '' : 's'} left` : 'All done';
    $('home-progress').textContent = n ? `${n} day streak` : 'No streak yet';
    if (timer) picked = null;                    // afterwards it goes to the next one that's left
    if (timer && timer.up) center({ look: 'on up', name: timer.text, big: "Time's up", button: 'Finished it', other: 'Something else' }, () => run('answer', 'done', 'c-error'), toToday);
    else if (timer) center({ look: timer.paused ? 'on paused' : 'on', name: timer.text, step: timer.paused ? 'Paused, still blocking' : '', button: timer.paused ? 'Keep going' : 'Pause', other: 'Finish or end' }, () => run('pauseTimer', !timer.paused, 'c-error'), toToday);
    else if (filled.length < 3) { picked = null; center({ look: 'clock' }); tellTime(); }
    else {
        if (picked && t.slots[picked.n].done !== picked.done) picked = null;       // checked off since you clicked it
        const n = picked ? picked.n : t.slots.findIndex((x) => !x.done), x = t.slots[n];
        if (!x || t.allDone) center({ look: 'sliced', name: "That's all three", step: `${span(t.score.today)} today`, button: 'Do 3 more' }, () => run('moreSlots', null, 'c-error'));
        else if (x.done) center({ look: 'sliced', name: x.text, step: 'Done' });
        else center({ look: 'sliced ready', name: x.text, big: `${x.minutes}:00`, button: 'Start' }, () => run('startSlot', { n, text: x.text, minutes: x.minutes }, 'c-error'));
        slices.forEach(({ c, name }, i) => {
            const y = t.slots[i];
            c.setAttribute('class', `${y.done ? 'done' : ''} ${i === n && !t.allDone ? 'now' : ''}`);
            c.setAttribute('aria-pressed', i === n);
            c.setAttribute('aria-label', name.textContent = `${y.text}, ${y.done ? 'done' : `${y.minutes} min`}`);
        });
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
