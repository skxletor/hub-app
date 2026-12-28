// Stands in for windows.ps1: repeats whatever is written in the file HUB_WINDOWS_FILE.
const fs = require('fs'); let last = ''; setInterval(() => { let t = ''; try { t = fs.readFileSync(process.env.HUB_WINDOWS_FILE, 'utf8').trim(); } catch { /* none yet */ } if (t && t !== last) { last = t; console.log(t); } }, 100);
