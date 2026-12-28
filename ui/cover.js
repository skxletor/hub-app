// Sits on top of a blocked site or app until the timer ends or you leave it.
const $ = (id) => document.getElementById(id);
let t = { blocked: new URLSearchParams(location.search).get('name') };
function tick() {
    if (!t.timer) return;
    const s = Math.max(0, Math.ceil((t.timer.ends - Date.now()) / 1000));
    $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function draw(next) { t = { ...next, blocked: next.blocked || t.blocked }; if (t.blocked) $('what').textContent = `${t.blocked.replace('RobloxPlayer', 'Roblox')} can wait`; if (t.timer) $('doing').textContent = t.timer.short; tick(); }
$('let-in').onclick = () => hub.call('letIn', t.blocked);
setInterval(tick, 250);
hub.onStatus((s) => draw(s.today));
hub.call('today').then((s) => draw(s.today));
