// The three slots. The same ones show on the Today page and in the daily question,
// so typing in one place fills in the other.
function makeSlots(list, { onError = () => {}, onStart = () => {} } = {}) {
    const node = (tag, className, more) => Object.assign(document.createElement(tag), { className }, more);
    const send = async (name, value) => { const r = (await hub.call(name, value).catch(() => null)) || { error: 'Something went wrong. Try again.' }; onError(r.error || ''); return r; };
    let busy = false;
    const rows = [0, 1, 2].map((n) => {
        const row = node('li', 'slot'), tick = node('button', 'tick', { type: 'button' }), what = node('input', 'what', { type: 'text', maxLength: 200, spellcheck: false, autocomplete: 'off' });
        const time = node('span', 'time'), mins = node('input', 'mins', { type: 'text', inputMode: 'numeric', maxLength: 3 }), start = node('button', 'go', { type: 'button', textContent: 'Start' });
        const x = { row, tick, what, mins, start, slot: null };
        const step = (by, name) => { const b = node('button', 'step', { type: 'button', textContent: by < 0 ? '\u2212' : '+' }); b.setAttribute('aria-label', name); b.onclick = () => { mins.value = Math.min(180, Math.max(5, (Number(mins.value) || 0) + by)); save(); }; return b; };
        what.setAttribute('aria-label', `Thing ${n + 1}`);
        mins.setAttribute('aria-label', `Minutes for thing ${n + 1}`);
        let soon = null;
        const save = () => { clearTimeout(soon); soon = null; return send('setSlot', { n, text: what.value, minutes: mins.value }); };
        x.flush = () => (soon ? save() : null);
        const look = () => { start.disabled = busy || x.slot.done || !what.value.trim(); tick.disabled = x.slot.on || (!x.slot.done && !what.value.trim()); };
        what.oninput = () => { look(); clearTimeout(soon); soon = setTimeout(save, 400); };
        what.onblur = () => x.flush();
        what.onkeydown = (e) => { if (e.key !== 'Enter') return; const next = rows[n + 1]; if (next && !next.what.disabled) next.what.focus(); else what.blur(); };
        mins.onfocus = () => mins.select();
        mins.onkeydown = (e) => { if (e.key === 'Enter') mins.blur(); };
        // Leaving it empty or typing nonsense puts back what it was.
        mins.onblur = async () => { const v = Number(mins.value); if (!(v >= 1 && v <= 180)) mins.value = x.slot.minutes; else await save(); };
        start.onclick = async () => { clearTimeout(soon); soon = null; const r = await send('startSlot', { n, text: what.value, minutes: mins.value }); if (!r.error) onStart(); };
        tick.onclick = async () => { await x.flush(); send('checkSlot', { n, on: !x.slot.done }); };
        time.append(step(-5, '5 minutes less'), mins, node('span', 'unit', { textContent: 'min' }), step(5, '5 minutes more'));
        row.append(tick, what, time, start);
        x.draw = (slot) => {
            x.slot = slot;
            const locked = slot.done || slot.on;
            if (document.activeElement !== what && !soon) what.value = slot.text;
            if (document.activeElement !== mins) mins.value = slot.minutes;
            what.title = slot.text;
            what.disabled = mins.disabled = locked;
            for (const b of time.querySelectorAll('.step')) b.disabled = locked;
            row.classList.toggle('done', slot.done);
            row.classList.toggle('on', slot.on);
            tick.setAttribute('aria-pressed', slot.done);
            tick.setAttribute('aria-label', slot.done ? `Undo thing ${n + 1}` : `Check off thing ${n + 1}`);
            look();
        };
        return x;
    });
    list.replaceChildren(...rows.map((x) => x.row));
    return {
        draw(t) { busy = !!t.timer; t.slots.forEach((slot, i) => rows[i].draw(slot)); },
        flush: () => Promise.all(rows.map((x) => x.flush())),
    };
}
