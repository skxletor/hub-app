// One task's own window.
const $ = (id) => document.getElementById(id), key = new URLSearchParams(location.search).get('key');
const el = (tag, text, className) => { const n = document.createElement(tag); if (text) n.textContent = text; if (className) n.className = className; return n; };
const span = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`);
const WHY = { missing: "Claude Code isn't on this PC.", signin: 'Claude Code needs you to sign in.', old: 'Claude Code needs an update.', limit: "You've hit your Claude limit for now.", slow: 'Claude took too long. Try again.', error: "Claude couldn't do this one. Try again." };
let p = null, drawn = '', typing = null;

async function run(name, value) {
    const r = (await hub.call(name, value).catch(() => null)) || { error: 'Something went wrong. Try again.' };
    $('error').textContent = r.error || '';
    return r;
}
function clock() {
    if (!p || !p.timer || !p.timer.here) return;
    const s = Math.max(0, Math.ceil((p.timer.ends - (p.timer.paused || Date.now())) / 1000));
    $('start').textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} ${p.timer.paused ? 'left, paused' : 'left'}` : "Time's up";
}
async function draw() {
    const next = await hub.call('taskPage', key).catch(() => null);
    if (!next) { $('error').textContent = 'This task is gone from your list.'; $('actions').hidden = true; return; }
    if (document.activeElement !== $('mine') && !typing) $('mine').value = next.mine;
    const same = JSON.stringify({ ...next, mine: '' });
    p = next;
    if (same === drawn) return;
    drawn = same;
    const left = p.steps.filter((s) => !s.done), over = p.state === 'done';
    document.title = p.text;
    $('name').textContent = p.text;
    $('where').textContent = [p.section, p.kind === 'important' ? 'important' : '', p.due, p.worked ? `${span(p.worked)} so far` : ''].filter(Boolean).join(', ');
    $('summary').textContent = p.summary;
    $('start').disabled = !!p.timer || over;
    $('start').textContent = left.length ? `Start ${p.steps.length > left.length ? 'the next' : 'the first'} step, ${p.minutes} min` : `Start ${p.minutes} min`;
    $('done').textContent = left.length > 1 ? 'Whole task done' : 'Done';
    $('done').hidden = over;
    $('today').hidden = p.inToday;
    $('again').disabled = p.working;
    $('again').textContent = p.working ? 'Thinking' : p.made ? 'Redo' : 'Break it down';
    $('again').hidden = !p.claude;
    $('steps-note').textContent = p.working ? 'Claude is breaking this down. It can take half a minute.' : p.problem ? WHY[p.problem] || WHY.error : !p.claude ? 'Turn on "Let Claude set the timers" in Settings to get steps here.' : left.length ? `About ${span(left.reduce((n, s) => n + s.minutes, 0))} for the whole task. Each timer is one step.` : p.steps.length ? 'Every step is done.' : '';
    $('steps').replaceChildren(...p.steps.map((s, n) => {
        const li = el('li', '', s.done ? 'over' : ''), label = el('label'), box = Object.assign(el('input'), { type: 'checkbox', checked: s.done });
        box.onchange = () => run('tickStep', { key, n, on: box.checked });
        label.append(box, el('span', s.text));
        const go = Object.assign(el('button', `${s.minutes} min`), { disabled: !!p.timer || s.done || over, title: 'Start a timer for this step' });
        go.onclick = () => run('startTask', { key, minutes: s.minutes, step: s.text });
        li.append(label, go);
        return li;
    }));
    $('prompts-part').hidden = !p.prompts.length;
    $('prompts').replaceChildren(...p.prompts.map((q) => {
        const box = el('div', '', 'prompt'), top = el('div', '', 'head'), copy = el('button', 'Copy and open Claude');
        copy.onclick = async () => { await run('copyPrompt', q.text); copy.textContent = 'Copied, now paste it'; setTimeout(() => { copy.textContent = 'Copy and open Claude'; }, 4000); };
        top.append(el('b', q.label), copy);
        box.append(top, el('p', q.text));
        return box;
    }));
    const about = [...p.notes, p.about].filter(Boolean).join('\n');
    $('about-part').hidden = !about;
    $('about').textContent = about;
    clock();
}
const saveNotes = () => { clearTimeout(typing); typing = null; hub.call('writeNotes', { key, text: $('mine').value }); };
$('mine').oninput = () => { clearTimeout(typing); typing = setTimeout(saveNotes, 600); };
$('mine').onblur = () => { if (typing) saveNotes(); };
addEventListener('beforeunload', () => { if (typing) saveNotes(); });
$('start').onclick = () => run('startTask', { key, minutes: p.minutes });
$('done').onclick = () => run('finishTask', key);
$('today').onclick = () => run('addTask', key);
$('again').onclick = async () => { if (typing) saveNotes(); await run('breakDown', key); };
hub.onStatus(draw);
setInterval(clock, 250);
draw();
