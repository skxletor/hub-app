// The home page: the logo, with a feature on each spoke. What's next, or the running timer, sits in the middle.
for (const id of ['today', 'progress', 'files', 'settings']) $(`to-${id}`).onclick = () => go(id);

let act = null, more = null, homeKey = '';       // what the middle's two buttons do, and which task its name opens
function center({ name = '', step = '', big = '', button = '', other = '', key = '', look = '' }, onGo, onMore) {
    $('center').className = look;
    $('c-name').textContent = name; $('c-name').disabled = !key; $('c-name').title = key ? name : '';
    $('c-step').textContent = step; $('c-step').title = step;
    $('c-big').textContent = big;
    $('c-go').textContent = button; $('c-go').hidden = !button;
    $('c-more').textContent = other; $('c-more').hidden = !other;
    act = onGo; more = onMore; homeKey = key;
}
function drawHome() {
    const t = s.today, c = s.copies, toToday = () => go('today');
    $('home-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    $('home-files').textContent = $('running').hidden ? 'Set it up' : s.state === 'on' && !s.paused && c && c.state === 'working' && c.left ? `Copying, ${c.left} left` : describe()[0];
    if (!t || !t.note) {
        $('home-today').textContent = t ? 'Not set up yet' : "Couldn't start";
        $('home-progress').textContent = '';
        return center(t ? { name: 'Pick your todo note', button: 'Get started' } : { name: 'Hub' }, toToday);
    }
    const left = t.picks.filter((p) => !p.state), next = left[0], timer = t.timer;
    $('home-today').textContent = left.length ? `${left.length} thing${left.length === 1 ? '' : 's'} left` : t.picks.length ? 'All done' : 'Nothing on your list';
    $('home-progress').textContent = `Level ${t.score.level}${t.score.streak ? `, ${t.score.streak} day streak` : ''}`;
    if (timer && timer.up) center({ look: 'on up', key: timer.key, name: timer.short, step: timer.partial ? timer.step : '', big: "Time's up", button: timer.partial ? 'Did it, next step' : 'Finished it', other: 'Something else' }, () => run('answer', timer.partial ? 'next' : 'done', 'c-error'), toToday);
    else if (timer) center({ look: timer.paused ? 'on paused' : 'on', key: timer.key, name: timer.short, step: timer.paused ? 'Paused, still blocking' : timer.step, button: timer.paused ? 'Keep going' : 'Pause', other: 'Finish or end' }, () => run('pauseTimer', !timer.paused, 'c-error'), toToday);
    else if (next) center({ key: next.key, name: next.short, step: `Up next, ${minutes[next.key] || next.minutes} min`, button: 'Start' }, () => run('startTask', { key: next.key, minutes: minutes[next.key] || next.minutes }, 'c-error'));
    else center({ name: t.picks.length ? "That's everything for today" : 'Nothing on your list' });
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
$('c-name').onclick = () => homeKey && taskPanel.open(homeKey);
