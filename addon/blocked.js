// Shown instead of a blocked site. Goes to the real page once the timer is over.
// It works both from Hub (hub.localhost) and from inside the add-on, for when Hub is closed.
const $ = (id) => document.getElementById(id), inAddon = location.protocol === 'chrome-extension:';
// Where you were headed comes after the #. It's kept for this tab only and taken out of the address.
if (location.hash.length > 1) { sessionStorage.setItem('asked', location.hash.slice(1)); history.replaceState(null, '', location.pathname); }
const asked = new URLSearchParams(sessionStorage.getItem('asked') || ''), name = asked.get('name') || 'This', to = /^https?:\/\//.test(asked.get('to') || '') ? asked.get('to') : '';
let s = null;
// Shorts only: a way through for one that's actually useful, and "Back to work" returns to the page you were on.
const from = /^https?:\/\//.test(asked.get('from') || '') ? asked.get('from') : '';
$('work').hidden = !(asked.get('part') && to);
$('work').onclick = () => location.replace(`${to.split('#')[0]}#for-work`);
const leave = (close) => () => (from ? location.replace(from) : close());
document.title = $('what').textContent = `${name} can wait`;

function look() {
    if (!s) return;
    const left = s.on && s.sites.some((x) => x.name === name) ? (s.left || s.until - Date.now()) : 0;
    if (left > 0) {
        const n = Math.ceil(left / 1000);
        $('clock').textContent = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
        $('doing').textContent = s.left ? `${s.task} (paused)` : s.task;
    } else if (to && document.visibilityState === 'visible') { s = null; location.replace(to); }        // hidden tabs wait, so nothing starts playing behind you
}
if (inAddon) {
    $('back').onclick = leave(async () => {
        const t = await chrome.tabs.getCurrent();
        if ((await chrome.tabs.query({ windowId: t.windowId })).length < 2) await chrome.tabs.create({ windowId: t.windowId });
        chrome.tabs.remove(t.id);
    });
    chrome.storage.session.onChanged.addListener((c) => { if (c.state) { s = c.state.newValue; look(); } });
    chrome.storage.session.get('state').then((x) => { s = x.state || { on: false }; look(); });
} else {
    $('back').onclick = leave(() => fetch('/back', { method: 'POST' }).catch(() => {}));
    // If Hub closes, this keeps counting down from what it last heard.
    const hear = () => fetch('/state').then((r) => r.json()).then((x) => { s = x; look(); }).catch(() => {});
    hear();
    setInterval(() => { if (document.visibilityState === 'visible') hear(); }, 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') hear(); });
}
document.addEventListener('visibilitychange', look);
setInterval(look, 250);
