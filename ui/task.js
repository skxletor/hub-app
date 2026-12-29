// The panel that opens over Hub when you click a task. Clicking the background closes it.
const taskPanel = (() => {
const panel = $('task');
const WHY = { missing: "Claude Code isn't on this PC.", signin: 'Claude Code needs you to sign in.', old: 'Claude Code needs an update.', limit: "You've hit your Claude limit for now.", slow: 'Claude took too long. Try again.', error: "Claude couldn't do this one. Try again." };
let key = '', p = null, drawn = '', typing = null;

async function ask(name, value) {
    const r = (await hub.call(name, value).catch(() => null)) || { error: 'Something went wrong. Try again.' };
    $('t-error').textContent = r.error || '';
    return r;
}
function clock() {
    if (!key || !p || !p.timer || !p.timer.here) return;
    const s = Math.max(0, Math.ceil((p.timer.ends - (p.timer.paused || Date.now())) / 1000));
    $('t-start').textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} ${p.timer.paused ? 'left, paused' : 'left'}` : "Time's up";
}
async function draw() {
    if (!key) return;
    const mine = key, next = await hub.call('taskPage', key).catch(() => null);
    if (mine !== key) return;                    // another one got opened meanwhile
    $('t-actions').hidden = !next;
    if (!next) { $('t-error').textContent = 'This task is gone from your list.'; return; }
    if (document.activeElement !== $('t-mine') && !typing) $('t-mine').value = next.mine;
    const same = JSON.stringify({ ...next, mine: '' });
    p = next;
    if (same === drawn) return;
    drawn = same;
    const left = p.steps.filter((s) => !s.done), over = p.state === 'done';
    $('t-name').textContent = p.text;
    $('t-where').textContent = [p.section, p.kind === 'important' ? 'important' : '', p.due, p.worked ? `${span(p.worked)} so far` : ''].filter(Boolean).join(', ');
    $('t-summary').textContent = p.summary;
    $('t-start').disabled = !!p.timer || over;
    $('t-start').textContent = left.length ? `Start ${p.steps.length > left.length ? 'the next' : 'the first'} step, ${p.minutes} min` : `Start ${p.minutes} min`;
    $('t-done').textContent = left.length > 1 ? 'Whole task done' : 'Done';
    $('t-done').hidden = over;
    $('t-today').hidden = p.inToday;
    $('t-again').disabled = p.working;
    $('t-again').textContent = p.working ? 'Thinking' : p.made ? 'Redo' : 'Break it down';
    $('t-again').hidden = !p.claude;
    $('t-steps-note').textContent = p.working ? 'Claude is breaking this down. It can take half a minute.' : p.problem ? WHY[p.problem] || WHY.error : !p.claude ? 'Turn on "Let Claude set the timers" in Settings to get steps here.' : left.length ? `About ${span(left.reduce((n, s) => n + s.minutes, 0))} for the whole task. Each timer is one step.` : p.steps.length ? 'Every step is done.' : '';
    $('t-steps').replaceChildren(...p.steps.map((s, n) => {
        const li = el('li', '', s.done ? 'over' : ''), label = el('label'), box = Object.assign(el('input'), { type: 'checkbox', checked: s.done });
        box.onchange = () => ask('tickStep', { key, n, on: box.checked });
        label.append(box, el('span', s.text));
        const go = Object.assign(el('button', `${s.minutes} min`), { disabled: !!p.timer || s.done || over, title: 'Start a timer for this step' });
        go.onclick = () => ask('startTask', { key, minutes: s.minutes, step: s.text });
        li.append(label, go);
        return li;
    }));
    $('t-prompts-part').hidden = !p.prompts.length;
    $('t-prompts').replaceChildren(...p.prompts.map((q) => {
        const box = el('div', '', 'prompt'), top = el('div', '', 'head'), copy = el('button', 'Copy and open Claude');
        copy.onclick = async () => { await ask('copyPrompt', q.text); copy.textContent = 'Copied, now paste it'; setTimeout(() => { copy.textContent = 'Copy and open Claude'; }, 4000); };
        top.append(el('b', q.label), copy);
        box.append(top, el('p', q.text));
        return box;
    }));
    const about = [...p.notes, p.about].filter(Boolean).join('\n');
    $('t-about-part').hidden = !about;
    $('t-about').textContent = about;
    clock();
}
const saveNotes = () => { clearTimeout(typing); typing = null; hub.call('writeNotes', { key, text: $('t-mine').value }); };
$('t-mine').oninput = () => { clearTimeout(typing); typing = setTimeout(saveNotes, 600); };
$('t-mine').onblur = () => { if (typing) saveNotes(); };
$('t-start').onclick = () => ask('startTask', { key, minutes: p.minutes });
$('t-done').onclick = () => ask('finishTask', key);
$('t-today').onclick = () => ask('addTask', key);
$('t-again').onclick = async () => { if (typing) saveNotes(); await ask('breakDown', key); };
hub.onStatus(draw);
setInterval(clock, 250);

function open(k) {
    if (typing) saveNotes();
    key = k;
    drawn = '';
    p = null;
    for (const id of ['t-name', 't-where', 't-summary', 't-error', 't-steps-note', 't-about']) $(id).textContent = '';
    $('t-steps').replaceChildren();
    $('t-prompts-part').hidden = $('t-about-part').hidden = true;
    $('t-mine').value = '';
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
    draw();
    hub.call('openedTask', k);                  // the first time, Claude breaks it down
}
$('t-close').onclick = () => panel.close();
// Only a press that starts on the background, so selecting text and letting go outside doesn't close it.
panel.onpointerdown = (e) => { if (e.target === panel) panel.close(); };
panel.onclose = () => { if (typing) saveNotes(); key = ''; };
hub.onTask(open);
return { open };
})();
