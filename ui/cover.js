// Sits on top of a blocked site or app until the timer ends or you leave it.
const $ = (id) => document.getElementById(id);
let t = null;
function tick() {
    if (!t || !t.timer) return;
    const s = Math.max(0, Math.ceil((t.timer.ends - Date.now()) / 1000));
    $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function draw(next) { t = next; if (t.blocked) $('what').textContent = `${t.blocked.replace('RobloxPlayer', 'Roblox')} can wait`; if (t.timer) $('doing').textContent = t.timer.short; tick(); }
$('let-in').onclick = () => hub.call('letIn');
setInterval(tick, 250);
hub.onStatus((s) => draw(s.today));
hub.call('today').then((s) => draw(s.today));
