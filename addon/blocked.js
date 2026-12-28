// Shown instead of a blocked site. Goes to the real page once it's allowed again.
const $ = (id) => document.getElementById(id);
const asked = new URLSearchParams(location.search), name = asked.get('name') || 'This', to = /^https?:\/\//.test(asked.get('to') || '') ? asked.get('to') : '';
let s = null;
document.title = $('what').textContent = `${name} can wait`;

function look() {
    if (!s) return;
    const left = s.on && !s.allowed.includes(name) && s.sites.some((x) => x.name === name) ? s.until - Date.now() : 0;
    if (left > 0) {
        const n = Math.ceil(left / 1000);
        $('clock').textContent = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
        $('doing').textContent = s.task;
    } else if (to && document.visibilityState === 'visible') { s = null; location.replace(to); }        // hidden tabs wait, so nothing starts playing behind you
}
$('let-in').onclick = () => chrome.runtime.sendMessage({ letIn: name });
$('back').onclick = async () => {
    const t = await chrome.tabs.getCurrent();
    if ((await chrome.tabs.query({ windowId: t.windowId })).length < 2) await chrome.tabs.create({ windowId: t.windowId });
    chrome.tabs.remove(t.id);
};
chrome.storage.session.onChanged.addListener((c) => { if (c.state) { s = c.state.newValue; look(); } });
chrome.storage.session.get('state').then((x) => { s = x.state || { on: false }; look(); });
document.addEventListener('visibilitychange', look);
setInterval(look, 250);
