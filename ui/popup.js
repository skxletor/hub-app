// The little box in the corner: the countdown, "time's up", and the occasional nudge.
const $ = (id) => document.getElementById(id);
let t = null, height = 0;
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function draw(next) {
    t = next;
    const task = t.picks.find((p) => !p.state), timer = t.timer;
    $('timer').hidden = !(timer && t.popup === 'timer');
    $('up').hidden = !(timer && t.popup === 'up');
    $('ask').hidden = !(task && t.popup === 'ask');
    if (timer) { $('doing').textContent = timer.short; $('up-title').textContent = `Time's up: ${timer.short}`; }
    if (task) {
        $('ask-title').textContent = task.short;
        $('ask-step').textContent = task.step || (task.due ? `This one's ${task.due}.` : task.section);
        $('ask-start').textContent = `Start ${task.minutes} min`;
        $('ask-start').onclick = () => hub.call('startTask', { key: task.key, minutes: task.minutes });
    }
    tick();
    const h = Math.ceil($('box').getBoundingClientRect().height);
    if (h > 20) { height = h; hub.call('popupHeight', h); }
}
function tick() { if (t && t.timer) $('clock').textContent = clock(t.timer.ends - Date.now()); }
const answer = (what) => async () => { const r = await hub.call('answer', what); $('up-error').textContent = r.error || ''; if (r.error) draw(t); };
$('up-done').onclick = answer('done');
$('up-worked').onclick = answer('worked');
$('up-more').onclick = answer('more');
$('close').onclick = () => hub.call('closePopup');
$('ask-open').onclick = $('open-timer').onclick = () => hub.call('openToday');
setInterval(tick, 250);
hub.onStatus((s) => draw(s.today));
document.fonts.ready.then(() => hub.call('today')).then((s) => draw(s.today));
