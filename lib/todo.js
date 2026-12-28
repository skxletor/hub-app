// Reads the Obsidian todo note: headings are sections, bullets are tasks, and
// indented bullets are notes about the task above them. The note is only ever
// changed to cross out (or un-cross) one task.
const fs = require('fs');

const HEADING = /^#{1,6}\s+(.+?)\s*#*$/, BOLD = /^(?:\*\*|__)(.+?)(?:\*\*|__):?$/;
const BULLET = /^([ \t]*)([-*+]|\d+[.)])[ \t]+(?:\[(.)\][ \t]+)?(.*)$/;
const width = (space) => space.replace(/\t/g, '    ').length;
const crossed = (t) => /^~~.+~~$/.test(t.trim());

// Obsidian's symbols, taken out so a task reads like plain words.
const plain = (t) => t.replace(/!?\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/~~|\*\*|__|==|`/g, '').replace(/\s+/g, ' ').trim();
const keyOf = (section, text) => `${section}\n${text}`;

function read(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/), tasks = [], sections = [];
    const styled = lines.some((l) => HEADING.test(l) || BOLD.test(l.trim()));
    let section = '', parent = null, at = 0, code = false;
    if (lines[0] === '---') { const end = lines.indexOf('---', 1); if (end > 0) at = end + 1; }       // Obsidian's properties box
    for (let i = at; i < lines.length; i++) {
        const l = lines[i], b = BULLET.exec(l);
        if (/^\s*(```|~~~)/.test(l)) { code = !code; continue; }
        if (code) continue;
        if (b) {
            const indent = width(b[1]), words = plain(b[4]);
            if (!/[\p{L}\p{N}]/u.test(words)) { parent = null; continue; }       // an empty bullet or just an emoji
            const done = crossed(b[4]) || /[xX-]/.test(b[3] || '');
            if (parent && indent > parent.indent) { parent.lines.push(i); if (!done) parent.notes.push(words); continue; }
            parent = { key: keyOf(section, words), section, text: words, notes: [], done, line: i, lines: [i], indent };
            tasks.push(parent);
            continue;
        }
        if (!l.trim()) continue;
        const h = HEADING.exec(l) || BOLD.exec(l.trim()) || (!styled && !/^\s/.test(l) && BULLET.test(lines[i + 1] || '') && [l, l.trim()]);
        if (h) { section = plain(h[1]); parent = null; if (!sections.includes(section)) sections.push(section); }
    }
    return { sections, tasks };
}

// Crosses out one task (and its notes), leaving every other character alone.
function cross(text, key, on) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n', lines = text.split(/\r?\n/);
    const task = read(text).tasks.find((t) => t.key === key && t.done !== on);
    if (!task) return null;
    for (const i of task.lines) {
        const m = /^(\s*(?:[-*+]|\d+[.)])[ \t]+)(?:\[(.)\]([ \t]+))?(.*?)(\s*)$/.exec(lines[i]);
        if (!m || !m[4]) continue;
        if (m[2] !== undefined) lines[i] = `${m[1]}[${on ? 'x' : ' '}]${m[3]}${m[4]}${m[5]}`;
        else if (on !== crossed(m[4])) lines[i] = m[1] + (on ? `~~${m[4]}~~` : m[4].slice(2, -2)) + m[5];
    }
    return lines.join(eol);
}
const load = async (file) => read(await fs.promises.readFile(file, 'utf8'));
async function mark(file, key, on) {
    const before = await fs.promises.readFile(file, 'utf8'), after = cross(before, key, on);
    if (after === null) return false;
    await fs.promises.writeFile(file, after);
    return true;
}
module.exports = { read, cross, load, mark, keyOf };
