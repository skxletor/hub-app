// Sits on top of a blocked site until the timer ends or you leave it. For apps it's
// a small window of its own, shown instead of the app.
const $ = (id) => document.getElementById(id);
let t = { blocked: new URLSearchParams(location.search).get('name') };
const card = new URLSearchParams(location.search).has('card');
$('back').hidden = !card;
$('how').hidden = card;
$('back').onclick = () => hub.call('closeCard');
if (card) addEventListener('keydown', (e) => { if (e.key === 'Escape') hub.call('closeCard'); });
function tick() {
    if (!t.timer) return;
    const s = Math.max(0, Math.ceil((t.timer.ends - (t.timer.paused || Date.now())) / 1000));
    $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function draw(next) { t = { ...next, blocked: next.blocked || t.blocked }; if (t.blocked) $('what').textContent = `${t.blocked.replace('RobloxPlayer', 'Roblox')} can wait`; if (t.timer) $('doing').textContent = t.timer.paused ? `${t.timer.short} (paused)` : t.timer.short; tick(); }
setInterval(tick, 250);
hub.onStatus((s) => draw(s.today));
hub.call('today').then((s) => draw(s.today));
