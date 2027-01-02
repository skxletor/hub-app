// The hub app: window, tray icon, settings, and starting each feature.
const { app, BrowserWindow, Tray, Menu, Notification, dialog, ipcMain, shell, clipboard, safeStorage, powerMonitor, powerSaveBlocker, nativeImage, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const P = require('./lib/protocol');
const { Folder } = require('./lib/folder');
const { Link } = require('./lib/link');
const update = require('./lib/update');
const { Copies } = require('./lib/copies');
const backblaze = require('./lib/backblaze');
const { SolidWorks } = require('./lib/solidworks');
const { Views } = require('./lib/views');
const { TodayFeature } = require('./lib/today-windows');
const workouts = require('./lib/workouts');

const SERVER = process.env.HUB_SERVER || 'wss://login-node-tcxf.onrender.com/hub/device';
const RENDER_PAGE = 'https://dashboard.render.com';
const PAGE = path.join(__dirname, 'ui', 'index.html');
const ICON = path.join(__dirname, 'ui', 'icon.png');
const ITERATIONS = 600000;
const GB = 1e9;

let win, tray, link, copies, solidworks, views, today, haveSolidWorks = false, setupNotes = null, awake, found = null, quitting = false, problem = '', updating = '';
const activity = [];
let workoutsSoon;

const startup = require('./lib/startup')(global.hub);

// ---- Settings (saved in the app data folder) ----
const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const settings = { root: '', salt: '', master: '', hubKey: '', paused: false, startUp: true, keepAwake: false, capGB: 4, month: '', used: 0, toldTray: false,
    b2: '', stars: [], done: [], copyGB: 9, autoViews: false, today: {}, workouts: null };     // Backblaze is free up to 10
try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile, 'utf8'))); }
catch (e) { if (e.code !== 'ENOENT') { try { fs.renameSync(settingsFile, settingsFile + '.broken'); } catch { /* keep going */ } } }
function saveSettings() {
    clearTimeout(saveSettings.soon);
    saveSettings.soon = null;
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile + '.new', JSON.stringify(settings, null, 1));
    fs.renameSync(settingsFile + '.new', settingsFile);
}
const saveSoon = () => { saveSettings.soon = saveSettings.soon || setTimeout(saveSettings, 5000); };

// Keys are locked with Windows' own protection, so only this Windows account can read them.
const hide = (text) => safeStorage.encryptString(text).toString('base64');
function reveal(box) { try { return box ? safeStorage.decryptString(Buffer.from(box, 'base64')) : ''; } catch { return ''; } }

// ---- Monthly data limit ----
const meter = {
    roll() { const m = new Date().toISOString().slice(0, 7); if (settings.month !== m) { settings.month = m; settings.used = 0; } },
    left() { this.roll(); return Math.max(0, settings.capGB * GB - settings.used); },
    add(n) { this.roll(); settings.used += n; saveSoon(); statusSoon(); },
};

function log(text) {
    activity.unshift({ text, time: Date.now() });
    activity.length = Math.min(activity.length, 150);
    statusSoon();
}

// ---- Files feature ----
async function startFiles() {
    if (link) { link.stop(); link = null; }
    if (copies) { copies.stop(); copies = null; }
    if (solidworks) { views.stop(); solidworks.stop(); solidworks = views = null; }
    problem = '';
    const master = reveal(settings.master), hubKey = reveal(settings.hubKey);
    if (settings.root && settings.master && !(master && hubKey)) problem = 'keys';
    if (settings.root && master && hubKey) {
        const folder = new Folder(settings.root, (p) => shell.trashItem(p));
        try { await folder.start(); } catch { problem = 'folder'; }
        if (!problem) startCopies(folder, P.unb64(master));
        if (!problem && haveSolidWorks) startSolidWorks(folder);
        if (!problem && !settings.paused) {
            link = new Link({ url: SERVER, hubKey, master: P.unb64(master), salt: P.unb64(settings.salt), iterations: ITERATIONS, folder, meter, name: path.basename(settings.root) || settings.root });
            link.copies = copies;
            link.solidworks = solidworks;
            link.on('state', (now) => { statusSoon(); if (now === 'on' && copies) copies.soon(1000); });
            link.on('visitors', statusSoon);
            link.on('activity', (text) => {
                log(text);
                if (/^Too many wrong/.test(text)) toast('Files are locked for 15 minutes', 'Someone typed the wrong Files password 5 times on your website.');
            });
            link.on('problem', (e) => console.error(e));
            link.start();
        }
    }
    stayAwake();
    statusSoon();
}
// Copies in Backblaze for when this PC is off.
function startCopies(folder, master) {
    const saved = reveal(settings.b2);
    if (!saved) { if (settings.b2) problem = 'keys'; return; }
    copies = new Copies({ b2: backblaze.open(JSON.parse(saved)), master, salt: P.unb64(settings.salt), iterations: ITERATIONS, folder, name: path.basename(settings.root) || settings.root, cap: settings.copyGB * GB, memory: settings });
    copies.on('status', statusSoon);
    copies.on('memory', () => { saveSettings(); statusSoon(); });
    copies.on('activity', log);
    copies.on('caught-up', (name) => toast('Change saved to this PC', `${name} was changed on your website while this PC was off.`));
    copies.on('problem', (e) => console.error(e));
    copies.start();
}
// 3D views of SolidWorks files.
function startSolidWorks(folder) {
    solidworks = new SolidWorks({ folder });
    solidworks.on('state', (p, s) => {
        if (s.state === 'ready') { log(`3D view ready: ${p}`); if (copies) copies.soon(1000); }
        if (s.state === 'failed') log(`No 3D view of ${p}: ${s.why}`);
        statusSoon();
    });
    solidworks.on('note', log);
    views = new Views({ solidworks, wait: viewsWait });
    views.on('change', statusSoon);
    solidworks.on('problem', (e) => { console.error(e); log(`SolidWorks said: ${String(e.message).slice(0, 300)}`); });
}
// By itself, Hub only makes them when nobody is using the PC and it's plugged in.
const viewsWait = () => !settings.autoViews ? 'off' : powerMonitor.isOnBatteryPower() ? 'battery' : powerMonitor.getSystemIdleTime() < 120 ? 'using' : '';
const catchUpViews = () => views && views.go().catch((e) => console.error(e));
function stayAwake() {
    const want = settings.keepAwake && !settings.paused && !!settings.root;
    if (want && awake === undefined) awake = powerSaveBlocker.start('prevent-app-suspension');
    if (!want && awake !== undefined) { powerSaveBlocker.stop(awake); awake = undefined; }
}

// ---- What the window can ask for ----
function status() {
    meter.roll();
    return {
        version: global.hub.version,
        root: settings.root, hasPassword: !!settings.master, paused: settings.paused, startUp: settings.startUp, keepAwake: settings.keepAwake,
        capGB: settings.capGB, usedGB: settings.used / GB, state: link ? link.state : 'off', detail: link ? link.detail : '', problem,
        visitors: link ? link.count() : 0, activity,
        solidworks: haveSolidWorks, autoViews: settings.autoViews, views: views ? views.status : null,
        copies: settings.b2 ? { ...(copies ? copies.status : { state: 'off' }), skipped: copies ? copies.status.skipped.slice(0, 20) : [], usedGB: copies ? copies.status.used / GB : 0, capGB: settings.copyGB, stars: settings.stars, notes: setupNotes } : null,
        today: today ? today.view() : null,
        update: found && { version: found.version, notes: found.notes, needsDownload: found.needsDownload }, updating,
    };
}
let statusTimer;
function statusSoon() {
    statusTimer = statusTimer || setTimeout(() => {
        statusTimer = null;
        if (win && !win.isDestroyed()) win.webContents.send('status', status());
        if (today) today.refresh();
        if (tray) tray.setToolTip(`Hub: ${trayText()}`);
    }, 150);
}
const trayText = () => !settings.root || !settings.master ? 'not set up yet' : settings.paused ? 'sharing paused' : link && link.state === 'on' ? 'connected' : 'not connected';

const calls = {
    status,
    async pickFolder() {
        const r = await dialog.showOpenDialog(win, { title: 'Pick the folder to share', properties: ['openDirectory', 'createDirectory'] });
        if (r.canceled) return {};
        const real = fs.realpathSync(r.filePaths[0]);
        const no = tooMuch(real);
        if (no) return { error: no };
        if (settings.root !== real) settings.stars = [];       // stars belong to the old folder
        settings.root = real;
        saveSettings();
        log(`Sharing ${real}`);
        await startFiles();
        return {};
    },
    async setPassword(password) {
        if (typeof password !== 'string' || password.length < 14 || password.length > 500) return { error: 'Use at least 14 characters. A few random words works great.' };
        if (!safeStorage.isEncryptionAvailable()) return { error: "Windows wouldn't lock the key safely, so nothing was saved. Restart your PC and try again." };
        const salt = P.random(16);
        const master = await P.deriveMaster(password, salt, ITERATIONS);
        settings.salt = P.b64(salt);
        settings.master = hide(P.b64(master));
        if (!reveal(settings.hubKey)) settings.hubKey = hide(crypto.randomBytes(32).toString('base64url'));
        saveSettings();
        log('Files password set');
        await startFiles();
        return {};
    },
    copyKey() {
        const key = reveal(settings.hubKey);
        if (!key) return { error: 'Set your Files password first.' };
        clipboard.writeText(key);
        setTimeout(() => { if (clipboard.readText() === key) clipboard.clear(); }, 5 * 60 * 1000);
        return {};
    },
    async newKey() {
        const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel', 'Make a new key'], defaultId: 0, cancelId: 0, message: 'Make a new hub key?', detail: "Your PC will disconnect until you paste the new key into Render." });
        if (r.response !== 1) return {};
        settings.hubKey = hide(crypto.randomBytes(32).toString('base64url'));
        saveSettings();
        await startFiles();
        return calls.copyKey();
    },
    // Connects Backblaze: checks the key, tries a real upload and download, then starts.
    async connectBackblaze({ keyId, appKey } = {}) {
        if (!settings.master) return { error: 'Finish setting up Files first.' };
        let key;
        try { key = await backblaze.lookUp(String(keyId || '').trim(), String(appKey || '').trim()); await backblaze.tryOut(key); }
        catch (e) { console.error(e.message); return { error: e.friendly || "Couldn't reach Backblaze. Check your internet and try again." }; }
        settings.b2 = hide(JSON.stringify(key));
        saveSettings();
        log('Backblaze connected');
        await startFiles();
        await calls.checkBackblaze();
        return {};
    },
    // The two things that live outside this app: Render's copy of the key, and the bucket's website permission.
    async checkBackblaze() {
        const saved = reveal(settings.b2);
        if (!saved) return {};
        setupNotes = await backblaze.outside(JSON.parse(saved), SERVER);
        statusSoon();
        return {};
    },
    async disconnectBackblaze() {
        const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel', 'Turn off'], defaultId: 0, cancelId: 0, message: 'Turn off online copies?', detail: 'This deletes the copies from Backblaze. The real files on this PC are not touched.' });
        if (r.response !== 1) return {};
        try { if (copies) { await copies.wipe(); copies = null; } } catch { return { error: "Couldn't delete the copies. Check your internet and try again." }; }
        settings.b2 = '';
        settings.stars = [];
        setupNotes = null;
        saveSettings();
        await startFiles();
        return {};
    },
    async star(what) {
        if (!copies) return {};
        const r = await dialog.showOpenDialog(win, { title: 'Pick what to star', defaultPath: settings.root, properties: [what === 'folder' ? 'openDirectory' : 'openFile', 'multiSelections'] });
        for (const p of r.canceled ? [] : r.filePaths) {
            const rel = path.relative(settings.root, fs.realpathSync(p));
            if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return { error: 'Pick something inside your shared folder.' };
            copies.star(rel.split(path.sep).join('/'), true);
        }
        return {};
    },
    everything(on) { if (copies) copies.star('', !!on); return {}; },
    copyLimit(gb) {
        const n = Number(gb);
        if (!(n >= 0.5 && n <= 5000)) return { error: 'Pick a number from 0.5 to 5000.' };
        settings.copyGB = n;
        saveSettings();
        if (copies) { copies.cap = n * GB; copies.soon(200); }
        statusSoon();
        return {};
    },
    unstar(p) { if (copies && settings.stars.includes(p)) copies.star(p, false); return {}; },
    openBackblaze: () => shell.openExternal('https://secure.backblaze.com/app_keys.htm'),
    openBuckets: () => shell.openExternal('https://secure.backblaze.com/b2_buckets.htm'),
    openRender: () => shell.openExternal(RENDER_PAGE),
    openFolder: () => settings.root && shell.openPath(settings.root),
    retry: () => (link ? link.reconnectNow() : startFiles()),
    async pause(on) { settings.paused = !!on; saveSettings(); log(on ? 'Sharing paused' : 'Sharing resumed'); await startFiles(); },
    async autoViews(on) { settings.autoViews = !!on; saveSettings(); statusSoon(); catchUpViews(); },
    async makeViews() {
        if (!views) return {};
        if (await solidworks.isOpen()) return { error: 'SolidWorks is open. Close it, then try again.' };
        views.go(true).catch((e) => console.error(e));
        return {};
    },
    startUp(on) { settings.startUp = !!on; saveSettings(); applyStartUp(); statusSoon(); },
    keepAwake(on) { settings.keepAwake = !!on; saveSettings(); stayAwake(); statusSoon(); },
    cap(gb) { const n = Number(gb); if (!(n >= 0.5 && n <= 1000)) return { error: 'Pick a number from 0.5 to 1000.' }; settings.capGB = n; saveSettings(); statusSoon(); return {}; },
    workouts: () => workouts.clean(settings.workouts),
    saveWorkouts(data) { settings.workouts = workouts.clean(data); clearTimeout(workoutsSoon); workoutsSoon = setTimeout(saveSettings, 400); return {}; },
    async pasteWorkout() {
        const r = workouts.paste(settings.workouts, await clipboard.readText());
        if (!r.error) { settings.workouts = r.data; saveSettings(); }
        return r;
    },
    async checkUpdate() { return lookForUpdate(true); },
    async installUpdate() {
        if (!found || found.needsDownload || updating) return {};
        updating = 'Downloading';
        statusSoon();
        try { await update.install(found, global.hub.versions); }
        catch (e) { console.error(e); updating = ''; statusSoon(); return { error: "The update didn't download. Check your internet and try again." }; }
        restart();
        return {};
    },
};
ipcMain.handle('hub', async (event, name, value) => {
    // Only this app's own page may use these.
    const from = event.senderFrame ? event.senderFrame.url.split(/[?#]/)[0] : '';
    if (from === pathToFileURL(PAGE).href) {
        if (Object.hasOwn(calls, name)) return calls[name](value);
        if (today && Object.hasOwn(today.calls, name)) return today.calls[name](value);
    }
    if (today && today.mayAsk(from, name)) return today.calls[name](value);         // the popup and the cover
    throw new Error('Not allowed');
});

// Sharing a whole drive or a Windows folder would be asking for trouble.
function tooMuch(dir) {
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const within = (inner, outer) => { const r = path.relative(outer.toLowerCase(), inner.toLowerCase()); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
    if (same(path.parse(dir).root, dir)) return "That's a whole drive. Pick a folder inside it instead.";
    if (same(dir, app.getPath('home')) || within(app.getPath('home'), dir)) return "That's your whole user folder, passwords and all. Pick a smaller folder inside it.";
    if ([process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].some((p) => p && within(dir, p))) return 'That folder belongs to Windows. Pick one of your own.';
    if (within(dir, path.join(app.getPath('home'), 'AppData')) || within(app.getPath('userData'), dir)) return 'Apps keep private data in there. Pick one of your own folders.';
    return '';
}

// ---- Updates ----
async function lookForUpdate(asked) {
    try { found = await update.check(global.hub); statusSoon(); return { found: !!found }; }
    catch (e) { if (asked) return { error: "Couldn't check for updates. Try again in a bit." }; return {}; }
}
function restart() {
    quitting = true;
    saveSettings();
    if (link) link.stop();
    if (copies) copies.stop();
    if (solidworks) { views.stop(); solidworks.stop(); }
    if (today) today.stop();
    startup.healthy();
    app.relaunch();
    app.exit(0);
}

// ---- Window, tray and startup ----
function toast(title, body) { if (Notification.isSupported()) { const n = new Notification({ title, body, icon: ICON }); n.on('click', show); n.show(); } }
function applyStartUp() { if (process.platform === 'win32' && app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.startUp, args: ['--hidden'] }); }
function show() {
    if (!win || win.isDestroyed()) createWindow(true);
    else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
}
// 1280 by 940 the first time, or what fits. After that, whatever size you left it at.
function windowSize() {
    const { width: w, height: h } = screen.getPrimaryDisplay().workAreaSize, was = settings.window || {};
    const fit = (want, least, most) => Math.min(most, Math.max(least, Math.round(want)));
    return { width: fit(was.width || Math.min(1280, w * 0.96), 700, w), height: fit(was.height || Math.min(940, h * 0.96), 580, h) };
}
function rememberSize() {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const { width, height } = win.getNormalBounds();
    settings.window = { width, height, max: win.isMaximized() };
    saveSettings();
}
function createWindow(visible) {
    win = new BrowserWindow({ ...windowSize(), minWidth: 700, minHeight: 580, show: false, title: 'Hub', icon: ICON, backgroundColor: '#23395B', autoHideMenuBar: true,
        webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    const big = settings.window && settings.window.max;
    win.once('ready-to-show', () => { if (visible) { if (big) win.maximize(); win.show(); } });
    if (big && !visible) win.once('show', () => win.maximize());
    let sizing; for (const what of ['resize', 'maximize', 'unmaximize']) win.on(what, () => { clearTimeout(sizing); sizing = setTimeout(rememberSize, 600); });
    win.on('close', (e) => {
        if (quitting) return;
        e.preventDefault();
        win.hide();
        if (!settings.toldTray) { settings.toldTray = true; saveSettings(); toast('Hub is still running', 'Your files stay available. To quit, right-click the hub icon by the clock.'); }
    });
    win.loadFile(PAGE);
}

if (!app.requestSingleInstanceLock()) { startup.extraCopy(); app.exit(0); }
else {
    app.setAppUserModelId('com.justinprichardson.hub');
    app.on('second-instance', show);
    app.on('window-all-closed', () => {});
    app.on('before-quit', () => { quitting = true; if (link) link.stop(); if (copies) copies.stop(); if (solidworks) { views.stop(); solidworks.stop(); } if (today) today.stop(); saveSettings(); startup.healthy(); });
    app.whenReady().then(async () => {
        if (process.env.HUB_DATA && process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);     // testing only
        Menu.setApplicationMenu(null);
        app.on('web-contents-created', (_, c) => c.session.setPermissionRequestHandler((w, p, done) => done(false)));
        createWindow(!process.argv.includes('--hidden') || !settings.master);
        tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
        tray.on('click', show);
        tray.setContextMenu(Menu.buildFromTemplate([
            { label: 'Open Hub', click: show },
            { label: 'Open shared folder', click: () => calls.openFolder() },
            { type: 'separator' },
            { label: 'Quit', click: () => app.quit() },
        ]));
        applyStartUp();
        // If this ever breaks, Files should still work.
        try {
            today = new TodayFeature({ memory: settings.today, save: saveSettings, changed: statusSoon, log, show: (page) => { show(); if (page) win.webContents.send('go', page); }, main: () => win });
            today.start();
        } catch (e) { console.error(e); today = null; log(`Today couldn't start: ${e.message}`); }
        powerMonitor.on('resume', () => { if (link) { if (link.ws) link.ws.terminate(); setTimeout(() => link && link.reconnectNow(), 2000); } if (copies) copies.soon(5000); });
        haveSolidWorks = await SolidWorks.installed();
        await startFiles();
        catchUpViews();
        setInterval(catchUpViews, 60 * 1000);
        if (settings.b2) calls.checkBackblaze().catch(() => {});
        setTimeout(() => startup.healthy(), 10000);
        setTimeout(lookForUpdate, 5000);
        setInterval(lookForUpdate, 6 * 60 * 60 * 1000);
    });
}
