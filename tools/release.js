// Run:  node tools/release.js "What changed"
// after raising the version in package.json. It writes latest.json, the list
// the app reads to find out there's an update.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..');
const files = [];
function add(rel) {
    const full = path.join(root, rel);
    if (fs.statSync(full).isDirectory()) return fs.readdirSync(full).forEach((f) => add(`${rel}/${f}`));
    files.push({ path: rel, sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') });
}
['main.js', 'preload.js', 'package.json', 'lib', 'ui', 'addon', 'node_modules/ws'].forEach(add);
const { version } = require('../package.json');
fs.writeFileSync(path.join(root, 'latest.json'), JSON.stringify({ version, shell: 1, notes: process.argv[2] || '', files }, null, 1) + '\n');
console.log(`latest.json is ready for version ${version} (${files.length} files)`);
