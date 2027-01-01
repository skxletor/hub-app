// The little box in the corner: the question once a day, the countdown, and "time's up".
const $ = (id) => document.getElementById(id);
let t = null, opened = false;
const make = (tag, text, className) => { const n = document.createElement(tag); if (text) n.textContent = text; if (className) n.className = className; return n; };
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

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
    if (t.small) opened = false;
    $('timer').classList.toggle('small', t.small); $('timer').classList.toggle('below', t.below);
    $('timer').hidden = !(timer && t.popup === 'timer');
    $('up').hidden = !(timer && t.popup === 'up');
    $('ask').hidden = t.popup !== 'ask';
    if (timer) {
        menu(timer);
        $('open-timer').title = t.small ? `${timer.text}${timer.paused ? ' (paused)' : ''}. Click to open, or drag it.` : 'Click for more, or drag it out of the way';
        $('timer').classList.toggle('paused', !!timer.paused);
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
$('early-done').onclick = $('up-done').onclick = async () => { const r = await hub.call('finish'); $('up-error').textContent = $('menu-error').textContent = r.error || ''; };
$('early-stop').onclick = answer('stop');
$('menu-more').onclick = $('up-more').onclick = answer('more');
$('up-worked').onclick = answer('worked');
$('ask-open').onclick = $('menu-open').onclick = () => hub.call('openToday');
$('open-timer').onclick = () => { if (t.small) return hub.call('popupSmall', false); opened = !opened; draw(t); };
$('shrink').onclick = () => hub.call('popupSmall', true);
// Dragging: hold the time (or an empty part of "time's up") and move. A plain click still clicks.
let held = null, moved = false;
const canDrag = (e) => e.button === 0 && $('ask').hidden && (e.target.closest('#open-timer') || !e.target.closest('button, summary, #menu'));
addEventListener('pointerdown', (e) => { moved = false; if (canDrag(e)) { held = { x: e.screenX, y: e.screenY, on: false }; (e.target.closest('#open-timer') || document.body).setPointerCapture(e.pointerId); } });
addEventListener('pointermove', (e) => {
    if (!held) return;
    if (!held.on) { if (Math.hypot(e.screenX - held.x, e.screenY - held.y) < 5) return; held.on = moved = true; document.body.classList.add('dragging'); hub.call('popupDrag', 'start'); }
    hub.call('popupDrag', 'move');
});
const drop = () => { if (held && held.on) hub.call('popupDrag', 'end'); held = null; document.body.classList.remove('dragging'); };
addEventListener('pointerup', drop); addEventListener('pointercancel', drop); addEventListener('lostpointercapture', drop);
addEventListener('click', (e) => { if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); } }, true);
for (const d of document.querySelectorAll('details')) d.ontoggle = () => { size(); if (d.open) setTimeout(() => d.scrollIntoView({ block: 'nearest' }), 150); };
$('close').onclick = () => hub.call('closePopup');
setInterval(tick, 250);
hub.onStatus((s) => draw(s.today));
document.fonts.ready.then(() => hub.call('today')).then((s) => draw(s.today));
