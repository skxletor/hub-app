// The little play button. Lit means YouTube stays open during that thing's timer.
function youtubeButton() {
    const b = Object.assign(document.createElement('button'), { className: 'yt', type: 'button' }), svg = (tag, more) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(more)) n.setAttribute(k, v); return n; };
    const icon = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    icon.append(svg('rect', { x: 2, y: 5, width: 20, height: 14, rx: 4.5 }), svg('path', { d: 'M10 9v6l5-3z' }));
    b.append(icon);
    b.setAttribute('aria-label', 'Allow YouTube for this one');
    return b;
}
function drawYoutube(b, on) {
    b.setAttribute('aria-pressed', on);
    b.title = on ? 'YouTube stays open for this one' : 'Allow YouTube for this one';
}
// The slots. The same ones show on the Today page and in the daily question,
// so typing in one place fills in the other.
function makeSlots(list, { onError = () => {}, onStart = () => {} } = {}) {
    const node = (tag, className, more) => Object.assign(document.createElement(tag), { className }, more);
    const send = async (name, value) => { const r = (await hub.call(name, value).catch(() => null)) || { error: 'Something went wrong. Try again.' }; onError(r.error || ''); return r; };
    let busy = false;
    const rows = [];
    const make = (n) => {
        const row = node('li', 'slot'), what = node('input', 'what', { type: 'text', maxLength: 200, spellcheck: false, autocomplete: 'off' });
        const time = node('span', 'time'), mins = node('input', 'mins', { type: 'text', inputMode: 'numeric', maxLength: 3 }), start = node('button', 'go', { type: 'button', textContent: 'Start' });
        const del = node('button', 'del', { type: 'button', textContent: '\u00d7', title: 'Delete' });
        const yt = youtubeButton(), x = { row, what, mins, start, slot: null };
        const step = (by, name) => { const b = node('button', 'step', { type: 'button', textContent: by < 0 ? '\u2212' : '+' }); b.setAttribute('aria-label', name); b.onclick = () => { mins.value = Math.min(180, Math.max(5, (Number(mins.value) || 0) + by)); save(); }; return b; };
        what.setAttribute('aria-label', `Thing ${n + 1}`);
        mins.setAttribute('aria-label', `Minutes for thing ${n + 1}`);
        let soon = null;
        const save = () => { clearTimeout(soon); soon = null; return send('setSlot', { n, text: what.value, minutes: mins.value }); };
        x.flush = () => (soon ? save() : null);
        const look = () => { const blank = !what.value.trim(); start.disabled = busy || x.slot.done || blank; yt.disabled = x.slot.done || x.slot.on || blank; };
        what.oninput = () => { look(); clearTimeout(soon); soon = setTimeout(save, 400); };
        what.onblur = () => x.flush();
        what.onkeydown = (e) => { if (e.key !== 'Enter') return; const next = rows[n + 1]; if (next && !next.what.disabled) next.what.focus(); else what.blur(); };
        mins.onfocus = () => mins.select();
        mins.onkeydown = (e) => { if (e.key === 'Enter') mins.blur(); };
        // Leaving it empty or typing nonsense puts back what it was.
        mins.onblur = async () => { const v = Number(mins.value); if (!(v >= 1 && v <= 180)) mins.value = x.slot.minutes; else await save(); };
        start.onclick = async () => { clearTimeout(soon); soon = null; const r = await send('startSlot', { n, text: what.value, minutes: mins.value }); if (!r.error) onStart(); };
        yt.onclick = () => { const youtube = yt.getAttribute('aria-pressed') !== 'true'; drawYoutube(yt, youtube); clearTimeout(soon); soon = null; return send('setSlot', { n, text: what.value, minutes: mins.value, youtube }); };
        del.setAttribute('aria-label', `Delete thing ${n + 1}`);
        del.onclick = async () => { await x.flush(); send('removeSlot', n); };
        time.append(step(-5, '5 minutes less'), mins, node('span', 'unit', { textContent: 'min' }), step(5, '5 minutes more'));
        row.append(what, time, yt, start, del);
        x.draw = (slot, extra, youtube) => {
            x.slot = slot;
            const locked = slot.done || slot.on;
            if (document.activeElement !== what && !soon) what.value = slot.text;
            if (document.activeElement !== mins) mins.value = slot.minutes;
            what.title = slot.text;
            what.disabled = mins.disabled = locked;
            for (const b of time.querySelectorAll('.step')) b.disabled = locked;
            del.classList.toggle('off', slot.on || (!extra && !slot.text.trim()));       // nothing to delete on the 3 blank ones
            yt.hidden = !youtube;
            drawYoutube(yt, slot.youtube);
            row.classList.toggle('done', slot.done);
            row.classList.toggle('on', slot.on);
            look();
        };
        return x;
    };
    return {
        draw(t) {
            busy = !!t.timer;
            while (rows.length > t.slots.length) rows.pop().row.remove();
            while (rows.length < t.slots.length) { rows.push(make(rows.length)); list.append(rows[rows.length - 1].row); }
            t.slots.forEach((slot, i) => rows[i].draw(slot, t.slots.length > 3, t.youtube));
        },
        focus: (n) => rows[n] && rows[n].what.focus(),
        flush: () => Promise.all(rows.map((x) => x.flush())),
    };
}
