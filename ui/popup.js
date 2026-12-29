// The little box in the corner: the countdown, "time's up", and the occasional nudge.
const $ = (id) => document.getElementById(id);
let t = null, opened = false;
const make = (tag, text, className) => { const n = document.createElement(tag); if (text) n.textContent = text; if (className) n.className = className; return n; };
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const span = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`);
function morning(first) {
    const left = t.picks.filter((p) => !p.state), next = t.agenda.find((e) => !e.allDay && !/^sleep$/i.test(e.title)), idea = t.ideas[0];
    $('hello').textContent = t.hour < 12 ? "Morning! Here's today" : t.hour < 17 ? "Hey! Here's today" : "Evening! Here's what's left today";
    $('day-line').textContent = [t.score.streak > 1 ? `${t.score.streak} day streak.` : '', next ? `Next up: ${next.title} at ${new Date(next.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.` : 'Nothing else on your calendar today.'].filter(Boolean).join(' ');
    $('list').replaceChildren(...left.slice(0, 5).map((p) => { const n = document.createElement('li'), name = document.createElement('span'), more = document.createElement('span'); name.textContent = p.short; n.onclick = () => hub.call('openTask', p.key); more.textContent = p.due || `${p.minutes} min`; more.className = 'soft'; n.append(name, more); return n; }));
    $('idea').hidden = !idea;
    if (idea) { $('idea-text').textContent = idea.text; $('idea-add').onclick = () => hub.call('takeIdea', idea.text); }
    $('morning-start').textContent = `Start with the first, ${first.minutes} min`;
    $('morning-start').onclick = () => hub.call('startTask', { key: first.key, minutes: first.minutes });
}

// Clicking the countdown opens this above it.
function menu(timer) {
    $('menu').hidden = !opened;
    $('open-timer').setAttribute('aria-expanded', opened);
    if (!opened) return;
    $('menu-task').textContent = timer.short;
    $('menu-step').textContent = timer.step;
    $('early-next').hidden = $('early-whole').hidden = !timer.partial;
    $('early-done').textContent = timer.partial ? 'Did it, stop here' : 'Yep, finished';
    $('early-done').classList.toggle('main', !timer.partial);
    const steps = timer.steps, tasks = t.picks.filter((p) => !p.state && p.key !== timer.key), left = steps.filter((x) => !x.done).length;
    $('left-title').textContent = steps.length ? `What's left (${left} step${left === 1 ? '' : 's'})` : "What's left today";
    $('left-steps').replaceChildren(...steps.map((x) => { const n = make('li', '', x.done ? 'over' : x.text === timer.step ? 'now' : ''); n.append(make('span', x.text), make('span', x.done ? 'done' : x.text === timer.step ? 'now' : `${x.minutes} min`, 'soft')); return n; }));
    $('left-more').hidden = !steps.length || !tasks.length;
    $('left-tasks').replaceChildren(...(tasks.length ? tasks.map((p) => { const n = make('li', '', 'link'); n.append(make('span', p.short), make('span', p.due || (p.stepsLeft ? span(p.minutesLeft) : `${p.minutes} min`), 'soft')); n.onclick = () => hub.call('openTask', p.key); return n; }) : steps.length ? [] : [make('li', 'This is the last one.', 'soft')]));
}
// How tall it wants to be, even when the window is still shorter than that.
function size() {
    const h = $('timer').hidden ? $('box').scrollHeight : $('bar').offsetHeight + (opened ? $('menu').scrollHeight + 1 : 0);
    if (h > 20) hub.call('popupHeight', Math.ceil(h));
}

function draw(next) {
    t = next;
    if (!t.timer || t.popup !== 'timer') { opened = false; for (const d of document.querySelectorAll('details')) d.open = false; $('menu-error').textContent = ''; }
    const task = t.picks.find((p) => !p.state), timer = t.timer;
    $('timer').hidden = !(timer && t.popup === 'timer');
    $('up').hidden = !(timer && t.popup === 'up');
    $('ask').hidden = !(task && t.popup === 'ask');
    $('morning').hidden = !(task && t.popup === 'morning');
    $('win').hidden = !(t.won && t.popup === 'win');
    if (task && t.popup === 'morning') morning(task);
    if (t.won) {
        const w = t.won;
        $('win-title').textContent = w.up ? `Level ${w.level}!` : w.reached ? "That's your goal for today!" : `+${w.points} points`;
        $('win-text').textContent = `${w.up || w.reached ? `+${w.points} points. ` : ''}${span(w.today)} today, goal is ${span(w.goal)}.`;
        $('win-bar').value = Math.min(1, w.today / w.goal);
    }
    if (timer) { menu(timer); $('doing').textContent = timer.paused ? 'Paused' : timer.short; $('pause').textContent = timer.paused ? 'Keep going' : 'Pause'; $('pause').onclick = () => hub.call('pauseTimer', !timer.paused); $('up-title').textContent = `Time's up: ${timer.partial ? timer.step : timer.short}`; $('up-next').hidden = !timer.partial; $('up-done').textContent = timer.partial ? 'Did it, stop here' : 'Finished it'; $('up-done').classList.toggle('main', !timer.partial); }
    if (task) {
        $('ask-title').textContent = task.short;
        $('ask-step').textContent = task.step || (task.due ? `This one's ${task.due}.` : task.section);
        $('ask-start').textContent = `Start ${task.minutes} min`;
        $('ask-start').onclick = () => hub.call('startTask', { key: task.key, minutes: task.minutes });
    }
    tick();
    size();
}
function tick() { if (t && t.timer) $('clock').textContent = clock(t.timer.ends - (t.timer.paused || Date.now())); }
const answer = (what) => async () => { const r = await hub.call('answer', what); $('up-error').textContent = $('menu-error').textContent = r.error || ''; if (r.error) draw(t); };
$('early-next').onclick = answer('next');
$('early-done').onclick = answer('done');
$('early-stop').onclick = answer('stop');
$('menu-more').onclick = answer('more');
$('early-whole').onclick = async () => { const r = await hub.call('finishTask', t.timer.key); $('menu-error').textContent = r.error || ''; size(); };
$('open-timer').onclick = () => { opened = !opened; draw(t); };
for (const d of document.querySelectorAll('details')) d.ontoggle = () => { size(); if (d.open) setTimeout(() => d.scrollIntoView({ block: 'nearest' }), 150); };
$('up-next').onclick = answer('next');
$('up-done').onclick = answer('done');
$('up-worked').onclick = answer('worked');
$('up-more').onclick = answer('more');
$('close').onclick = $('close-morning').onclick = () => hub.call('closePopup');
$('morning-open').onclick = $('ask-open').onclick = $('menu-open').onclick = () => hub.call('openToday');
setInterval(tick, 250);
hub.onStatus((s) => draw(s.today));
document.fonts.ready.then(() => hub.call('today')).then((s) => draw(s.today));
