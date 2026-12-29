// The Progress page: levels, streak, and a calendar of time worked.
let monthShown = 0, dayShown = '';              // how many months back, and which day is open
const dayMinutes = (d) => (d ? d.list.reduce((n, s) => n + s.min, 0) : 0);

async function drawProgress() {
    const p = await hub.call('progress').catch(() => null);
    if (!p) return;
    $('p-level').textContent = `Level ${p.level}`;
    $('p-level-bar').value = p.into / p.need;
    $('p-level-text').textContent = `${p.need - p.into} points to level ${p.level + 1}`;
    $('p-streak').textContent = `${p.streak} day${p.streak === 1 ? '' : 's'}`;
    $('p-streak-text').textContent = p.streak ? 'in a row. Weekends off are free. Missing one weekday is fine, two in a row resets it.' : '10 minutes starts a streak.';
    $('p-today').textContent = span(p.today);
    $('p-today-bar').value = Math.min(1, p.today / p.goal);
    $('p-today-text').textContent = `of your ${span(p.goal)} goal today`;

    const [y, m] = p.day.split('-').map(Number), first = new Date(y, m - 1 - monthShown, 1), days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const key = (d) => `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (!dayShown) dayShown = p.day;
    $('month').textContent = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    $('month-next').disabled = !monthShown;
    const cells = [...Array(7)].map((_, i) => el('span', new Date(2023, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'short' }), 'soft'));
    for (let i = 0; i < first.getDay(); i++) cells.push(el('span'));
    for (let d = 1; d <= days; d++) {
        const k = key(d), min = dayMinutes(p.days[k]), b = el('button', String(d));
        // Darker means closer to the goal: some, half, all of it, double.
        b.dataset.heat = !min ? 0 : min < p.goal / 2 ? 1 : min < p.goal ? 2 : min < p.goal * 2 ? 3 : 4;
        if (min) b.append(el('small', span(min)));
        b.disabled = k > p.day;
        b.classList.toggle('now', k === p.day);
        b.setAttribute('aria-pressed', k === dayShown);
        b.setAttribute('aria-label', `${first.toLocaleDateString(undefined, { month: 'long' })} ${d}, ${span(min)}`);
        b.onclick = () => { dayShown = k; drawProgress(); };
        cells.push(b);
    }
    $('days').replaceChildren(...cells);

    const day = p.days[dayShown], [a, c, e] = dayShown.split('-').map(Number);
    $('day-title').textContent = `${new Date(a, c - 1, e).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${day && dayMinutes(day) ? `, ${span(dayMinutes(day))}` : ''}`;
    $('day-list').replaceChildren(...(day && day.list.length ? day.list.map((s) => { const n = el('li'); n.append(el('time', `${time(s.at)}, ${s.min} min`), `${s.text}${s.how === 'done' ? ' (finished)' : s.how === 'step' ? ' (one step)' : ''}`); return n; }) : [el('li', 'No timers this day.')]));
    const most = Math.max(1, ...p.week.map((w) => w.min));
    $('week').replaceChildren(...(p.week.length ? p.week.map((w) => { const n = el('li'), bar = Object.assign(el('progress'), { max: most, value: w.min }); bar.setAttribute('aria-hidden', 'true'); n.append(el('span', w.section), bar, el('span', span(w.min), 'soft')); return n; }) : [el('li', 'Your time per section shows up here after your first timer.')]));
}
$('month-back').onclick = () => { monthShown++; drawProgress(); };
$('month-next').onclick = () => { monthShown = Math.max(0, monthShown - 1); drawProgress(); };
