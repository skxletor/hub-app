// The see-through window for when you finish from the little timer. It bursts from wherever that was.
const at = new URLSearchParams(location.search), part = (k, other) => { const v = Number(at.get(k)); return v > 0 && v <= 1 ? v : other; };
confetti({ from: [[part('x', 0.5), part('y', 0.9)]], count: 110 });
