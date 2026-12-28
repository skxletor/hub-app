// Starts the newest version of the hub. Updates land in the user's app data
// folder, and if one keeps crashing on startup, this goes back a version.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

if (process.env.HUB_DATA) app.setPath('userData', process.env.HUB_DATA);      // for testing
const data = app.getPath('userData');
const versions = path.join(data, 'versions');
const file = path.join(data, 'boot.json');
const readJson = (f, other) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return other; } };
const write = (b) => { try { fs.mkdirSync(data, { recursive: true }); fs.writeFileSync(file, JSON.stringify(b)); } catch { /* not worth stopping for */ } };
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

const builtIn = readJson(path.join(__dirname, 'package.json')).version;
const boot = { bad: [], trying: '', count: 0, ...readJson(file, {}) };
if (boot.trying && boot.count >= 2) { boot.bad.push(boot.trying); boot.trying = ''; boot.count = 0; }

let found = [];
try { found = fs.readdirSync(versions).filter((v) => /^\d+\.\d+\.\d+$/.test(v) && fs.existsSync(path.join(versions, v, '.complete'))); } catch { /* no updates yet */ }
const pick = found.filter((v) => newer(v, builtIn) > 0 && !boot.bad.includes(v)).sort(newer).pop();

if (pick) { boot.count = boot.trying === pick ? boot.count + 1 : 1; boot.trying = pick; }
write(boot);

global.hub = {
    shell: 1,                       // goes up only when the "engine" changes
    version: pick || builtIn,
    bad: boot.bad,
    versions,
    // Called once this version has clearly started fine. Only then is it safe
    // to throw out older ones, since they're the backup if this one breaks.
    healthy() {
        write({ ...boot, trying: '', count: 0 });
        for (const v of found) if (newer(v, pick || builtIn) < 0) fs.rm(path.join(versions, v), { recursive: true, force: true }, () => {});
    },
};
require(pick ? path.join(versions, pick, 'main.js') : './main.js');
