// The Progress page: total time, streak, and a calendar of time worked.
let monthShown = 0, dayShown = '';              // how many months back, and which day is open
const dayMinutes = (d) => (d ? d.list.reduce((n, s) => n + s.min, 0) : 0);

async function drawProgress() {
    const p = await hub.call('progress').catch(() => null);
    if (!p) return;
    $('p-total').textContent = span(p.total);
    $('p-streak').textContent = `${p.streak} day${p.streak === 1 ? '' : 's'}`;
    $('p-streak-text').textContent = p.streak ? 'in a row. Weekends off are free. Missing one weekday is fine, two in a row resets it.' : 'streak. Finish one thing to start it.';
    $('p-today').textContent = span(p.today);

    const [y, m] = p.day.split('-').map(Number), first = new Date(y, m - 1 - monthShown, 1), days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const key = (d) => `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (!dayShown) dayShown = p.day;
    $('month').textContent = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    $('month-next').disabled = !monthShown;
    const cells = [...Array(7)].map((_, i) => el('span', new Date(2023, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'short' }), 'soft'));
    for (let i = 0; i < first.getDay(); i++) cells.push(el('span'));
    for (let d = 1; d <= days; d++) {
        const k = key(d), min = dayMinutes(p.days[k]), b = el('button', String(d));
        // More color means more time: some, half an hour, an hour, two hours. The number only shows when you hover.
        b.dataset.heat = !min ? 0 : min < 30 ? 1 : min < 60 ? 2 : min < 120 ? 3 : 4;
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
}
$('month-back').onclick = () => { monthShown++; drawProgress(); };
$('month-next').onclick = () => { monthShown = Math.max(0, monthShown - 1); drawProgress(); };
