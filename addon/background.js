// Asks Hub (the app on this PC) what's blocked right now, and swaps those sites for
// blocked.html. It never sends Hub or anyone else which pages you visit.
const HUB = 'ws://127.0.0.1:47615';
const FINE = ['music.youtube.com'];             // allowed even while the rest of the site isn't
let socket = null;

const getState = async () => (await chrome.storage.session.get('state')).state || { on: false };
const setState = (state) => chrome.storage.session.set({ state });

// The blocked site this address belongs to, or null.
function siteOf(address, s) {
    if (!s.on || Date.now() >= s.until) return null;
    let u;
    try { u = new URL(address); } catch { return null; }
    const host = u.hostname.replace(/\.$/, ''), on = (d) => host === d || host.endsWith(`.${d}`);
    if (!/^https?:$/.test(u.protocol) || FINE.some(on)) return null;
    return s.sites.find((x) => !s.allowed.includes(x.name) && x.domains.some(on)) || null;
}
async function check(tab, address) {
    const site = address && siteOf(address, await getState());
    if (site) await chrome.tabs.update(tab, { url: `${chrome.runtime.getURL('blocked.html')}?${new URLSearchParams({ name: site.name, to: address })}` }).catch(() => {});
}
async function checkAll() { for (const t of await chrome.tabs.query({})) await check(t.id, t.url || t.pendingUrl); }

function connect() {
    if (socket) return;
    const mine = socket = new WebSocket(HUB);
    mine.onmessage = async (e) => {
        const s = JSON.parse(e.data);
        if (!s.sites) return;                   // just Hub keeping the line open
        await setState(s);
        checkAll();
        // Hub updated its copy of this add-on, so load the new one, but not in the middle of a timer.
        if (s.version !== chrome.runtime.getManifest().version && !s.on && (await chrome.storage.local.get('tried')).tried !== s.version) { await chrome.storage.local.set({ tried: s.version }); chrome.runtime.reload(); }
    };
    mine.onclose = () => { if (socket === mine) socket = null; setTimeout(connect, 5000); };
}

chrome.webNavigation.onBeforeNavigate.addListener((d) => { connect(); if (d.frameId === 0 && d.documentLifecycle !== 'prerender') check(d.tabId, d.url); });
chrome.tabs.onUpdated.addListener((id, change) => { if (change.url) check(id, change.url); });
chrome.runtime.onMessage.addListener((m, _, reply) => {
    (async () => {
        const s = await getState();
        if (m.letIn && s.on && !s.allowed.includes(m.letIn)) { s.allowed.push(m.letIn); await setState(s); if (socket && socket.readyState === 1) socket.send(JSON.stringify({ letIn: m.letIn })); }
        reply({});
    })();
    return true;
});
// Browsers put add-ons to sleep, so this checks in again every half minute.
chrome.alarms.create('hub', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
connect();
