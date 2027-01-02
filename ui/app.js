// The app's window. Adding a feature means adding a page here, and a spoke on the home page (home.js).
const $ = (id) => document.getElementById(id);
const PAGES = ['home', 'today', 'progress', 'workouts', 'files', 'settings'];
let s = null, updateError = '', changing = false, connectedOnce = false;

function go(page) {
    for (const id of PAGES) $(`page-${id}`).hidden = id !== page;
    if (page === 'progress') drawProgress();
    if (page === 'workouts') Workouts.open();
}
// The logo at the top of every page goes home. So do Esc and the mouse's back button.
for (const top of document.querySelectorAll('.top')) {
    const b = Object.assign(document.createElement('button'), { className: 'home', title: 'Home', onclick: () => go('home') });
    b.setAttribute('aria-label', 'Home');
    b.append(Object.assign(document.createElement('img'), { src: 'icon.png', alt: '' }));
    top.prepend(b);
}
const busy = () => document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !busy()) go('home'); });
addEventListener('mouseup', (e) => { if (e.button === 3 && !document.querySelector('dialog[open]')) go('home'); });

const WHY = {
    key: ["Render doesn't know this PC yet", 'Paste the hub key into Render as HUB_KEY and save. This keeps checking by itself.'],
    'old-server': ['The login server needs its update', "It's still running the old version, which doesn't know about the hub yet."],
    offline: ['No internet', "This PC looks offline. It'll reconnect by itself."],
};
function describe() {
    if (s.problem === 'folder') return ["Can't open the shared folder", 'It may have been moved, renamed, or be on a drive that is unplugged.'];
    if (s.problem === 'keys') return ['This PC forgot its keys', 'That can happen after a Windows reset. Set your Files password again in Settings.'];
    if (s.paused) return ['Sharing is paused', s.copies && s.copies.stars.length ? 'Your website can only open your starred copies until you turn it back on.' : 'Nobody can reach your files until you turn it back on.'];
    if (s.state === 'on') return ['Connected', s.visitors ? `Open on your website right now (${s.visitors} ${s.visitors === 1 ? 'device' : 'devices'}).` : 'Your files are ready on justinprichardson.com.'];
    if (WHY[s.detail]) return WHY[s.detail];
    if (s.state === 'connecting') return ['Connecting', 'This can take a minute if the server was asleep.'];
    return ["Can't reach the server", "It may be restarting. This keeps trying by itself."];
}

function draw(next) {
    s = next;
    if (s.state === 'on' && s.hasPassword) connectedOnce = true;
    const ready = s.root && s.hasPassword && !changing && (connectedOnce || s.paused || localStorage.getItem('setupDone'));
    if (ready) localStorage.setItem('setupDone', '1');
    $('setup').hidden = !!ready;
    $('running').hidden = !ready;

    $('step-folder').className = s.root ? 'done' : '';
    $('step-password').className = !s.root ? 'later' : s.hasPassword && !changing ? 'done' : '';
    $('step-render').className = !s.root || !s.hasPassword || changing ? 'later' : '';
    if (s.root) { $('folder-now').textContent = s.root; $('pick').textContent = 'Change folder'; $('pick').className = ''; }
    const [title, text] = describe();
    $('render-now').textContent = title;
    $('status-title').textContent = title;
    $('status-text').textContent = text;
    $('status-box').classList.toggle('on', s.state === 'on' && !s.paused);
    $('retry').hidden = s.state === 'on' || s.paused || s.state === 'connecting' || s.problem === 'keys';
    $('pause').textContent = s.paused ? 'Turn sharing on' : 'Pause sharing';
    $('pause').className = s.paused ? 'main' : '';
    $('root').textContent = s.root;
    $('used').value = Math.min(1, s.usedGB / s.capGB);
    $('used-text').textContent = `${s.usedGB < 0.1 ? Math.round(s.usedGB * 1000) + ' MB' : s.usedGB.toFixed(1) + ' GB'} of ${s.capGB} GB`;
    $('activity').replaceChildren(...(s.activity.length ? s.activity : [{ text: 'Nothing yet. Opened and changed files show up here.' }]).map((a) => {
        const li = document.createElement('li');
        if (a.time) li.append(Object.assign(document.createElement('time'), { textContent: new Date(a.time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }));
        li.append(a.text);
        return li;
    }));
    drawAway();
    $('start-up').checked = s.startUp;
    $('keep-awake').checked = s.keepAwake;
    $('views-row').hidden = !s.solidworks;
    $('auto-views').checked = s.autoViews;
    drawViews();
    drawToday(s.today);
    if (document.activeElement !== $('cap')) $('cap').value = s.capGB;
    $('version').textContent = `Version ${s.version}`;
    $('update').hidden = !s.update;
    if (s.update) {
        $('update-text').textContent = updateError || (s.update.needsDownload ? `Version ${s.update.version} is out, but it needs a fresh download.` : s.update.notes);
        $('update-go').hidden = s.update.needsDownload;
        $('update-go').disabled = !!s.updating;
        $('update-go').textContent = s.updating || `Update to ${s.update.version}`;
    }
    drawHome();
}

// How many 3D views are left to make, and what it's waiting for.
const VIEWS_WAIT = { off: 'They get made when you open them on your website, or all at once with this button.', battery: "Hub starts when this PC is plugged in and you're away.", using: "Hub starts once you haven't touched this PC for 2 minutes.", open: 'SolidWorks is open, so Hub is waiting until you close it.', hold: 'SolidWorks had trouble starting, so Hub will try again within half an hour.' };
function drawViews() {
    const v = s.views, files = (n) => `${n} SolidWorks file${n === 1 ? '' : 's'}`;
    $('views-now').hidden = !v;
    if (!v) return;
    const bad = v.failed ? `${files(v.failed)} couldn't be made. Recent activity on the Files page says why.` : '';
    $('views-title').textContent = v.making ? `Making 3D views, ${v.left} left` : v.left ? `${files(v.left)} without a 3D view` : v.failed ? 'Almost every 3D view is ready' : 'Every 3D view is ready';
    $('views-text').textContent = [v.making ? 'You can keep using this PC. Leave SolidWorks closed until this is done.' : v.left ? VIEWS_WAIT[v.why] || '' : '', bad].filter(Boolean).join(' ');
    $('make-views').hidden = v.making || !(v.left || v.failed);
    $('make-views').textContent = v.left ? 'Make them now' : 'Try again';
}

// The "When this PC is off" part.
const WHY_NOT = { big: 'is over 500 MB, which is too big for an online copy', full: "doesn't fit in your online storage limit", busy: 'is open in another program, so its copy will wait' };
const li = (...kids) => { const n = document.createElement('li'); n.append(...kids); return n; };
const button = (text, onclick) => Object.assign(document.createElement('button'), { textContent: text, onclick });
function drawAway() {
    const c = s.copies;
    $('away-setup').hidden = !!c;
    $('away-on').hidden = !c;
    $('b2-off').hidden = $('copy-form').hidden = !c;
    if (!c) return;
    const gb = c.usedGB < 0.1 ? `${Math.round(c.usedGB * 1000)} MB` : `${c.usedGB.toFixed(1)} GB`;
    $('copies-text').textContent = c.state === 'error' ? (c.text === 'key' ? "Backblaze isn't accepting the key anymore. Turn off online copies in Settings, then set it up with a new one." : "Can't reach Backblaze right now. Hub keeps trying by itself.")
        : c.state === 'working' ? (c.left ? `${c.text}. ${c.left} left.` : c.text)
            : !c.stars.length ? 'Nothing is starred yet. Star something here or on your website.'
                : `Starred files are copied and ready (${gb} of ${c.capGB} GB).`;
    const all = c.stars.includes('');
    $('everything').checked = all;
    $('star-buttons').hidden = all;
    if (document.activeElement !== $('copy-cap')) $('copy-cap').value = c.capGB;
    const n = c.notes || {}, todo = [];
    if (n.render === false) todo.push(li('Render needs the same Backblaze key. In ', b('login-node'), ', under ', b('Environment'), ', add ', b('B2_KEY_ID'), ' and ', b('B2_APP_KEY'), '. ', button('Open Render', () => run('openRender'))));
    if (n.site === false) todo.push(li("Backblaze isn't letting your website download yet. In your bucket's ", b('CORS Rules'), ', share everything with one origin, ', b('https://justinprichardson.com'), ', for both APIs. ', button('Open buckets', () => run('openBuckets'))));
    if (todo.length) todo.push(li(button('Check again', async (e) => { e.target.disabled = true; e.target.textContent = 'Checking'; await run('checkBackblaze'); })));
    $('todo').replaceChildren(...todo);
    $('stars').replaceChildren(...c.stars.filter(Boolean).map((p) => li(Object.assign(document.createElement('span'), { textContent: `\u2605 ${p}` }), button('Unstar', () => run('unstar', p)))));
    $('skipped').replaceChildren(...c.skipped.map(([p, why]) => li(`${p} ${WHY_NOT[why]}.`)));
}
const b = (text) => Object.assign(document.createElement('b'), { textContent: text });

// Runs something in the app and shows its error, if any.
async function run(name, value, errorAt) {
    if (errorAt) $(errorAt).textContent = '';
    const r = await hub.call(name, value).catch(() => ({ error: 'Something went wrong. Try again.' }));
    if (r && r.error && errorAt) $(errorAt).textContent = r.error;
    return r || {};
}
// Hub's own "are you sure". Gives back true or false. Clicking the background means no.
function sure(title, text, yes, no) {
    const box = $('sure');
    $('sure-title').textContent = title;
    $('sure-text').textContent = text;
    $('sure-yes').textContent = yes;
    $('sure-no').textContent = no;
    box.returnValue = '';
    $('sure-yes').onclick = () => box.close('yes');
    $('sure-no').onclick = () => box.close();
    box.onpointerdown = (e) => { const r = box.getBoundingClientRect(); if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) box.close(); };
    box.showModal();
    $('sure-no').focus();
    return new Promise((done) => { box.onclose = () => done(box.returnValue === 'yes'); });
}
function flash(button, text) { const was = button.textContent; button.textContent = text; setTimeout(() => { button.textContent = was; }, 2500); }

$('pick').onclick = () => run('pickFolder', null, 'pick-error');
$('change-folder').onclick = () => run('pickFolder', null, 'folder-error');
$('open-folder').onclick = () => run('openFolder');
$('open-render').onclick = () => run('openRender');
$('away-start').onclick = () => { $('b2-form').hidden = false; $('away-start').hidden = true; $('b2-id').focus(); };
$('open-b2').onclick = () => run('openBackblaze');
$('b2-form').onsubmit = async (e) => {
    e.preventDefault();
    $('b2-save').disabled = true;
    $('b2-save').textContent = 'Checking';
    const r = await run('connectBackblaze', { keyId: $('b2-id').value, appKey: $('b2-key').value }, 'b2-error');
    if (!r.error) { $('b2-id').value = $('b2-key').value = ''; $('b2-form').hidden = true; $('away-start').hidden = false; }
    $('b2-save').disabled = false;
    $('b2-save').textContent = 'Connect';
};
$('everything').onchange = (e) => run('everything', e.target.checked);
$('copy-form').onsubmit = async (e) => { e.preventDefault(); const r = await run('copyLimit', $('copy-cap').value, 'copy-note'); if (!r.error) flash(e.target.querySelector('button'), 'Saved'); };
$('star-folder').onclick = () => run('star', 'folder', 'star-error');
$('star-file').onclick = () => run('star', 'file', 'star-error');
$('disconnect-b2').onclick = () => run('disconnectBackblaze', null, 'b2-off-error');
$('copy-key').onclick = async () => { const r = await run('copyKey'); flash($('copy-key'), r.error ? 'Try again' : 'Copied'); };
$('retry').onclick = () => run('retry');
$('pause').onclick = () => run('pause', !s.paused);
$('start-up').onchange = (e) => run('startUp', e.target.checked);
$('keep-awake').onchange = (e) => run('keepAwake', e.target.checked);
$('auto-views').onchange = (e) => run('autoViews', e.target.checked);
$('make-views').onclick = () => run('makeViews', null, 'views-error');
$('cap-form').onsubmit = async (e) => { e.preventDefault(); const r = await run('cap', $('cap').value, 'cap-note'); if (!r.error) flash(e.target.querySelector('button'), 'Saved'); };
$('new-key').onclick = async () => { const r = await run('newKey'); if (r.error === undefined && !s.paused) flash($('new-key'), 'Done'); };
$('update-go').onclick = async () => { updateError = ''; const r = await run('installUpdate'); updateError = r.error || ''; draw(s); };
$('check-update').onclick = async () => {
    $('check-update').disabled = true;
    const r = await run('checkUpdate');
    $('update-note').textContent = r.error || (r.found ? 'There is an update. The button is on the home page.' : "You're on the newest version.");
    $('check-update').disabled = false;
};
$('change-password').onclick = () => { changing = true; draw(s); go('files'); $('pw').focus(); };

function showPassword(on) { for (const id of ['pw', 'pw2']) $(id).type = on ? 'text' : 'password'; $('pw-show').textContent = on ? 'Hide' : 'Show'; }
$('pw-show').onclick = () => showPassword($('pw').type === 'password');
$('pw-make').onclick = () => {
    // 5 random words from a list of 2,048
    const pick = crypto.getRandomValues(new Uint16Array(5));
    $('pw').value = [...pick].map((n) => WORDS[n % 2048]).join(' ');
    $('pw2').value = '';
    showPassword(true);
    $('pw-error').textContent = '';
    $('pw2').focus();
};
$('password-form').onsubmit = async (e) => {
    e.preventDefault();
    if ($('pw').value !== $('pw2').value) { $('pw-error').textContent = "Those two don't match."; return; }
    $('pw-save').disabled = true;
    const r = await run('setPassword', $('pw').value, 'pw-error');
    $('pw-save').disabled = false;
    if (r.error) return;
    $('pw').value = $('pw2').value = '';
    showPassword(false);
    changing = false;
    draw(await hub.call('status'));
};

// Once every page's script is in.
addEventListener('DOMContentLoaded', () => {
    go('home');
    hub.onStatus(draw);
    hub.onGo((page) => {
        if (page && page.done) return showDone(page.done);
        go(page);
        // From the daily question: the first blank one is ready to type in.
        if (page === 'today' && today && !today.timer) slots.focus(today.slots.findIndex((x) => !x.text.trim()));
    });
    hub.call('status').then(draw);
});
