// The little box in the corner: the question once a day, the countdown, and "time's up".
const $ = (id) => document.getElementById(id);
let t = null, opened = false;
const make = (tag, text, className) => { const n = document.createElement(tag); if (text) n.textContent = text; if (className) n.className = className; return n; };
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const slots = makeSlots($('slots'), { onError: (e) => { $('ask-error').textContent = e; size(); } });

// Clicking the countdown opens this above it.
function menu(timer) {
    $('menu').hidden = !opened;
    $('open-timer').setAttribute('aria-expanded', opened);
    if (!opened) return;
    $('menu-task').textContent = timer.text;
    const left = t.slots.filter((x) => x.text.trim() && !x.done && !x.on);
    $('left-tasks').replaceChildren(...(left.length ? left.map((x) => { const n = make('li'); n.append(make('span', x.text), make('span', `${x.minutes} min`, 'soft')); return n; }) : [make('li', 'This is the last one.', 'soft')]));
}
// How tall it wants to be, even when the window is still shorter than that.
function size() {
    const h = $('timer').hidden ? $('box').scrollHeight : $('bar').offsetHeight + (opened ? $('menu').scrollHeight + 1 : 0);
    if (h > 20) hub.call('popupHeight', Math.ceil(h));
}

function draw(next) {
    t = next;
    const timer = t.timer;
    if (!timer || t.popup !== 'timer') { opened = false; for (const d of document.querySelectorAll('details')) d.open = false; $('menu-error').textContent = ''; }
    $('timer').hidden = !(timer && t.popup === 'timer');
    $('up').hidden = !(timer && t.popup === 'up');
    $('ask').hidden = t.popup !== 'ask';
    slots.draw(t);
    if (timer) {
        menu(timer);
        $('doing').textContent = timer.paused ? 'Paused' : timer.text;
        $('pause').textContent = timer.paused ? 'Keep going' : 'Pause';
        $('pause').onclick = () => hub.call('pauseTimer', !timer.paused);
        $('up-title').textContent = `Time's up: ${timer.text}`;
    }
    tick();
    size();
}
function tick() { if (t && t.timer) $('clock').textContent = clock(t.timer.ends - (t.timer.paused || Date.now())); }
const answer = (what) => async () => { const r = await hub.call('answer', what); $('up-error').textContent = $('menu-error').textContent = r.error || ''; if (r.error) draw(t); };
$('early-done').onclick = $('up-done').onclick = answer('done');
$('early-stop').onclick = answer('stop');
$('menu-more').onclick = $('up-more').onclick = answer('more');
$('up-worked').onclick = answer('worked');
$('menu-open').onclick = () => hub.call('openToday');
$('open-timer').onclick = () => { opened = !opened; draw(t); };
for (const d of document.querySelectorAll('details')) d.ontoggle = () => { size(); if (d.open) setTimeout(() => d.scrollIntoView({ block: 'nearest' }), 150); };
const close = async () => { await slots.flush(); hub.call('closePopup'); };
$('close').onclick = $('ask-save').onclick = close;
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('ask').hidden) close(); });
setInterval(tick, 250);
hub.onStatus((s) => draw(s.today));
document.fonts.ready.then(() => hub.call('today')).then((s) => draw(s.today));
