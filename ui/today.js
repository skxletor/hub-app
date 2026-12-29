// The Today page and its settings.
let today = null, drawn = '';
const minutes = {};                              // timer lengths you've changed but not started
const KINDS = [['important', 'Important'], ['task', 'Task'], ['note', 'Just a note']];
const span = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`);
const el = (tag, text, className) => { const n = document.createElement(tag); if (text) n.textContent = text; if (className) n.className = className; return n; };
const time = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const CLAUDE = {
    '': 'Uses the Claude Code on this PC, and counts toward the limits of the account you signed in with there.',
    on: 'Working. Uses the Claude Code on this PC, and counts toward the limits of the account you signed in with there.',
    asking: 'Asking Claude now.',
    missing: "Claude Code isn't on this PC, so timers start at 25 minutes. Install it, sign in, then turn this off and on again.",
    signin: 'Claude Code needs you to sign in. Open it once, sign in, then turn this off and on again.',
    old: 'Your Claude Code is too old for this. Run "claude update" in a terminal, then turn this off and on again.',
    limit: "You've hit your Claude usage limit, so new timers start at 25 minutes for now.",
    slow: 'Claude took too long. Hub tries again in an hour.',
    error: "Claude Code had a problem. Hub tries again in an hour.",
};

function drawToday(t) {
    if (!t) return;
    today = t;
    tickClock();
    const now = JSON.stringify([t, new Date().toDateString()]);
    if (now === drawn) return;                   // nothing moved, so buttons under the mouse stay put
    drawn = now;
    $('today-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    $('today-setup').hidden = !!t.note;
    $('today-on').hidden = $('today-settings').hidden = !t.note;
    if (!t.note) return;
    $('note-problem').textContent = t.noteProblem === 'gone' ? "Your todo note isn't where it was. Pick it again in Settings." : t.noteProblem ? "Hub can't open your todo note right now. It keeps trying." : '';

    $('now').hidden = !t.timer;
    if (t.timer) { $('now-task').textContent = t.timer.text; $('now-step').textContent = t.timer.up ? (t.timer.partial ? `Did you finish this step? ${t.timer.step}` : 'Did you finish?') : t.timer.paused ? 'Paused. Sites and apps stay blocked.' : t.timer.step ? `${t.timer.part ? 'This step' : 'Start here'}: ${t.timer.step}` : ''; $('now-worked').hidden = !t.timer.up; $('now-next').hidden = !t.timer.partial; $('now-done').textContent = t.timer.partial ? 'Did it, stop here' : 'Finished it'; $('now-pause').hidden = $('now-stop').hidden = t.timer.up; $('now-pause').textContent = t.timer.paused ? 'Keep going' : 'Pause'; }
    for (const id of ['block', 'sites', 'apps', 'save-lists']) $(id).disabled = !!t.timer;
    $('picks').replaceChildren(...(t.picks.length ? t.picks.filter((p) => !t.timer || t.timer.key !== p.key).map(pickRow) : [el('li', "Nothing on your list. Add something in Obsidian and it'll show up here.")]));
    $('all-done').hidden = !t.picks.length || t.picks.some((p) => !p.state);
    $('goal-bar').value = Math.min(1, t.score.today / t.score.goal);
    $('goal-text').textContent = `${span(t.score.today)} of ${span(t.score.goal)} today`;
    $('streak-text').textContent = t.score.streak ? `${t.score.streak} day streak` : 'Work 10 minutes to start a streak';
    $('level-text').textContent = `Level ${t.score.level}`;
    if (!$('page-progress').hidden) drawProgress();
    $('ideas-part').hidden = !t.claude || !t.settings.suggest;
    $('more-ideas').disabled = t.thinking;
    $('more-ideas').textContent = t.thinking ? 'Thinking' : 'Think again';
    $('ideas').replaceChildren(...(t.ideas.length ? t.ideas.map((i) => {
        const n = el('li'), box = el('div', '', 'words'), buttons = el('div', '', 'buttons');
        box.append(el('p', i.text, 'name'), el('p', `${i.why}${/[.!?]$/.test(i.why) ? '' : '.'} About ${i.minutes} min.`));
        buttons.append(button('Do today', () => run('takeIdea', i.text)), button('No thanks', () => run('dropIdea', i.text)));
        n.append(box, buttons);
        return n;
    }) : [el('li', t.thinking ? 'Looking at your list and calendar.' : 'Nothing right now.', 'soft')]));
    $('claude-note').textContent = !t.claude ? '' : t.claudeState === 'asking' ? 'Claude is picking timer lengths.' : ['missing', 'signin', 'old'].includes(t.claudeState) ? CLAUDE[t.claudeState] : '';

    $('calendar-form').hidden = t.calendar;
    const rows = [...t.agenda.map((e) => ({ at: e.start, label: e.allDay ? 'All day' : `${time(e.start)} to ${time(e.end)}`, title: e.title })), ...t.deadlines.map((d) => ({ at: d.date, label: d.when[0].toUpperCase() + d.when.slice(1), title: d.title, later: true }))].sort((a, b) => !!a.later - !!b.later || a.at - b.at);
    $('agenda').replaceChildren(...(!t.calendar ? [] : t.calendarProblem ? [el('li', t.calendarProblem === 'keys' ? 'This PC forgot your calendar link. Disconnect it in Settings, then add it again.' : "Can't reach your calendar right now. Hub keeps trying.")] : []), ...rows.map((r) => { const n = el('li'); n.append(el('time', r.label), r.title); return n; }));
    if (t.calendar && !t.calendarProblem && !rows.length) $('agenda').append(el('li', 'Nothing else today, and no deadlines in the next two weeks.'));

    $('calendar-notes').hidden = !t.calendarNotes.length;
    $('calendar-notes-list').replaceChildren(...t.calendarNotes.map((e) => { const n = el('li'); n.append(el('time', new Date(e.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })), e.about ? `${e.title}: ${e.about}` : e.title); return n; }));
    $('rest').hidden = !t.rest.some((r) => r.tasks.length);
    $('rest-list').replaceChildren(...t.rest.filter((r) => r.tasks.length || r.skipped).map((r) => {
        const box = el('div'), head = el('div', '', 'head'), list = el('ul');
        head.append(el('h3', r.section || 'No section'), button(r.skipped ? 'Pick from this again' : "Don't pick from this", () => run('skipSection', { section: r.section, on: !r.skipped })));
        list.append(...r.tasks.map((x) => {
            const kind = el('select'), n = li(el('span'), kind, button('Do today', () => run('addTask', x.key, 'picks-error')));
            n.firstChild.append(opener(x));
            for (const [v, name] of KINDS) kind.append(Object.assign(el('option', name), { value: v }));
            kind.value = x.kind;
            kind.setAttribute('aria-label', `What "${x.short}" is`);
            kind.onchange = () => run('setKind', { key: x.key, kind: kind.value });
            n.className = x.kind;
            return n;
        }));
        box.append(head, list);
        return box;
    }));

    const s = t.settings, keep = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
    keep('per-day', s.perDay); keep('goal', s.goal); keep('every', s.every); keep('sites', s.sites.join('\n')); keep('apps', s.apps.join('\n'));
    $('popups').checked = s.popups; $('greet').checked = s.greet; $('suggest').checked = s.suggest; $('use-claude').checked = s.claude; $('block').checked = s.block;
    $('claude-state').textContent = CLAUDE[s.claude ? t.claudeState : ''] || CLAUDE.error;
    $('addon-now').textContent = t.addon.length ? `Connected to ${t.addon.join(' and ')}.` : 'Not connected, so Hub covers websites from the outside instead. The add-on blocks them properly.';
    $('addon-how').hidden = !!t.addon.length;
    if (t.addon.length) $('addon-steps').hidden = true;
    $('note-now').textContent = t.note;
    $('calendar-off').hidden = !t.calendar;
}

// A task's name, which opens its own window.
const opener = (t) => Object.assign(button(t.text, () => taskPanel.open(t.key)), { className: 'link', title: 'Open' });
function pickRow(p) {
    const row = el('li', '', p.state ? 'over' : ''), box = el('div', '', 'words');
    const why = p.state === 'worked' ? 'Got somewhere. It stays on your list.' : p.state ? 'Done' : p.stepsLeft ? `Step ${p.stepNow} of ${p.steps}: ${p.step}` : p.step ? `Start here: ${p.step}` : p.notes.join(', ');
    const line = el('p', p.section);
    if (p.kind === 'important' && !p.state) line.append(p.section ? ', ' : '', el('b', 'important'));
    if (p.due && !p.state) line.append(p.section ? ', ' : '', el('span', p.due, p.soon ? 'soon' : ''));
    const name = el('p', '', 'name');
    name.append(opener(p));
    box.append(name, line);
    if (why) box.append(el('p', why));
    if (p.stepsLeft > 1 && !p.state) box.append(el('p', `The whole task is about ${span(p.minutesLeft)}.`));
    row.append(box);
    if (p.state) { row.append(button('Undo', () => run('undoTask', p.key, 'picks-error'))); return row; }
    const length = el('div', '', 'length'), n = el('span'), show = () => { n.textContent = `${minutes[p.key] || p.minutes} min`; };
    const change = (by) => () => { minutes[p.key] = Math.min(120, Math.max(5, (minutes[p.key] || p.minutes) + by)); show(); };
    const less = button('\u2212', change(-5)), more = button('+', change(5));
    less.setAttribute('aria-label', '5 minutes less'); more.setAttribute('aria-label', '5 minutes more');
    if (p.byClaude) length.title = "Claude's pick";
    length.append(less, n, more);
    show();
    const go = button('Start', async () => { const r = await run('startTask', { key: p.key, minutes: minutes[p.key] || p.minutes }, 'picks-error'); if (!r.error) delete minutes[p.key]; });
    go.className = 'main';
    go.disabled = !!today.timer;
    const buttons = el('div', '', 'buttons');
    buttons.append(go, button('Swap', () => run('swapTask', p.key, 'picks-error')), button('Done', () => run('finishTask', p.key, 'picks-error')));
    row.append(length, buttons);
    return row;
}

function tickClock() {
    if (!today || !today.timer) return;
    const s = Math.max(0, Math.ceil((today.timer.ends - (today.timer.paused || Date.now())) / 1000));
    $('now-clock').textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : "Time's up";
    tickHome();
}
setInterval(tickClock, 250);

for (const [id, what] of [['now-next', 'next'], ['now-done', 'done'], ['now-worked', 'worked'], ['now-more', 'more']]) $(id).onclick = () => run('answer', what, 'now-error');
$('now-stop').onclick = async () => {
    if (await sure('End this timer?', "None of its minutes will count. If you just need a break, pause it instead. Everything stays blocked while it's paused.", 'End it', 'Keep going')) run('answer', 'stop', 'now-error');
};
$('now-pause').onclick = () => run('pauseTimer', !today.timer.paused, 'now-error');
$('pick-note').onclick = () => run('pickNote', null, 'note-error');
$('change-note').onclick = () => run('pickNote', null, 'change-note-error');
$('open-calendar').onclick = () => run('openCalendar');
$('calendar-form').onsubmit = async (e) => {
    e.preventDefault();
    $('ics-save').disabled = true;
    $('ics-save').textContent = 'Checking';
    const r = await run('setCalendar', $('ics').value, 'ics-error');
    if (!r.error) $('ics').value = '';
    $('ics-save').disabled = false;
    $('ics-save').textContent = 'Connect';
};
$('remove-calendar').onclick = () => run('removeCalendar');
$('addon-how').onclick = () => { $('addon-steps').hidden = !$('addon-steps').hidden; };
$('addon-address').onclick = async (e) => { await run('copyAddress'); flash(e.target, 'Copied'); };
$('addon-folder').onclick = async (e) => { await run('copyAddonFolder'); flash(e.target, 'Copied'); };
$('more-ideas').onclick = () => run('moreIdeas', null, 'ideas-error');
$('try-greeting').onclick = () => run('tryGreeting', null, 'greeting-error');
$('try-popup').onclick = () => run('tryPopup', null, 'every-error');
const set = (name, value, errorAt) => run('todaySetting', { name, value }, errorAt);
for (const id of ['greet', 'suggest']) $(id).onchange = (e) => set(id, e.target.checked);
$('goal-form').onsubmit = async (e) => { e.preventDefault(); const r = await set('goal', $('goal').value, 'goal-error'); if (!r.error) flash(e.submitter, 'Saved'); };
$('popups').onchange = (e) => set('popups', e.target.checked);
$('use-claude').onchange = (e) => set('claude', e.target.checked);
$('block').onchange = (e) => set('block', e.target.checked);
$('per-day-form').onsubmit = async (e) => { e.preventDefault(); const r = await set('perDay', $('per-day').value, 'per-day-error'); if (!r.error) flash(e.submitter, 'Saved'); };
$('every-form').onsubmit = async (e) => { e.preventDefault(); const r = await set('every', $('every').value, 'every-error'); if (!r.error) flash(e.submitter, 'Saved'); };
$('block-form').onsubmit = async (e) => { e.preventDefault(); const r = await set('sites', $('sites').value, 'block-error'); if (r.error) return; await set('apps', $('apps').value); flash(e.submitter, 'Saved'); };
