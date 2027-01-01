// The Today page and its settings.
let today = null, drawn = '';
const span = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`);
const el = (tag, text, className) => { const n = document.createElement(tag); if (text) n.textContent = text; if (className) n.className = className; return n; };
const time = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const slots = makeSlots($('slots'), { onError: (e) => { $('slots-error').textContent = e; } });

function drawToday(t) {
    if (!t) return;
    today = t;
    tickClock();
    slots.draw(t);
    const now = JSON.stringify([t, new Date().toDateString()]);
    if (now === drawn) return;                   // nothing moved
    drawn = now;
    $('today-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    $('now').hidden = !t.timer;
    if (t.timer) {
        $('now-task').textContent = t.timer.text;
        $('now-step').textContent = t.timer.up ? 'Did you finish?' : t.timer.paused ? 'Paused. Sites and apps stay blocked.' : '';
        $('now-worked').hidden = !t.timer.up;
        $('now-pause').hidden = $('now-stop').hidden = t.timer.up;
        $('now-pause').textContent = t.timer.paused ? 'Keep going' : 'Pause';
    }
    $('add-slot').disabled = t.slots.length >= t.most;
    if (!$('page-progress').hidden) drawProgress();

    const s = t.settings, keep = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
    for (const id of ['block', 'sites', 'apps', 'save-lists']) $(id).disabled = !!t.timer;
    keep('sites', s.sites.join('\n')); keep('apps', s.apps.join('\n'));
    $('greet').checked = s.greet; $('block').checked = s.block;
    $('addon-now').textContent = t.addon.length ? `Connected to ${t.addon.join(' and ')}.` : 'Not connected, so Hub covers websites from the outside instead. The add-on blocks them properly.';
    $('addon-how').hidden = !!t.addon.length;
    if (t.addon.length) $('addon-steps').hidden = true;
}

function tickClock() {
    if (!today || !today.timer) return;
    const s = Math.max(0, Math.ceil((today.timer.ends - (today.timer.paused || Date.now())) / 1000));
    $('now-clock').textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : "Time's up";
    tickHome();
}
setInterval(tickClock, 250);

// Every "Finished it" in this window ends up here.
async function finish(errorAt) {
    if (!today || !today.timer) return;
    const text = today.timer.text;
    holdHome(true);                              // so the home page doesn't jump ahead to the next thing first
    const r = await run('answer', 'done', errorAt);
    if (r.error) holdHome(false); else showDone(text);
}
$('now-done').onclick = () => finish('now-error');
for (const [id, what] of [['now-worked', 'worked'], ['now-more', 'more']]) $(id).onclick = () => run('answer', what, 'now-error');
$('now-stop').onclick = async () => {
    if (await sure('End this timer?', "None of its minutes will count. If you just need a break, pause it instead. Everything stays blocked while it's paused.", 'End it', 'Keep going')) run('answer', 'stop', 'now-error');
};
$('now-pause').onclick = () => run('pauseTimer', !today.timer.paused, 'now-error');
// From the home page it uses a blank slot first, if there is one.
async function addSlot(blankFirst) {
    let n = blankFirst ? today.slots.findIndex((x) => !x.text.trim()) : -1;
    if (n < 0) { const r = await run('addSlot', null, 'slots-error'); if (r.error) return; const t = (await hub.call('today')).today; drawToday(t); n = t.slots.length - 1; }
    slots.focus(n);
}
$('add-slot').onclick = () => addSlot();
$('addon-how').onclick = () => { $('addon-steps').hidden = !$('addon-steps').hidden; };
$('addon-address').onclick = async (e) => { await run('copyAddress'); flash(e.target, 'Copied'); };
$('addon-folder').onclick = async (e) => { await run('copyAddonFolder'); flash(e.target, 'Copied'); };
$('try-asking').onclick = () => run('tryAsking', null, 'asking-error');
const set = (name, value, errorAt) => run('todaySetting', { name, value }, errorAt);
for (const id of ['greet', 'block']) $(id).onchange = (e) => set(id, e.target.checked);
$('block-form').onsubmit = async (e) => { e.preventDefault(); const r = await set('sites', $('sites').value, 'block-error'); if (r.error) return; await set('apps', $('apps').value); flash(e.submitter, 'Saved'); };
