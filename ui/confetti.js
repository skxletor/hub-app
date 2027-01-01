// Confetti for finishing something. It draws over the page for about 3 seconds, clicks go
// right through it, and then it's gone. Skipped if Windows has animations turned off.
function confetti({ from = [[0.5, 0.62]], count = 150, power = 1 } = {}) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const old = document.getElementById('confetti');
    if (old) old.remove();
    const canvas = Object.assign(document.createElement('canvas'), { id: 'confetti' }), c = canvas.getContext('2d'), W = innerWidth, H = innerHeight, sharp = devicePixelRatio || 1;
    canvas.width = W * sharp; canvas.height = H * sharp;
    c.scale(sharp, sharp);
    document.body.append(canvas);
    const COLORS = ['#ffd23f', '#ff5d5d', '#3ddc97', '#4aa8ff', '#b68cff', '#ff9f43'], any = (a, b) => a + Math.random() * (b - a);
    const bits = Array.from({ length: count }, (_, i) => {
        const [x, y] = from[i % from.length], angle = any(-Math.PI * 0.9, -Math.PI * 0.1), speed = any(0.5, 1.5) * Math.sqrt(H) * 30 * power;
        return { x: x * W, y: y * H, vx: Math.cos(angle) * speed * 0.9, vy: Math.sin(angle) * speed, w: any(6, 11), h: any(8, 15), turn: any(0, 6), spin: any(-9, 9), flip: any(0, 6), color: COLORS[i % COLORS.length] };
    });
    let start = 0, was = 0;                      // starts once the window is really showing
    requestAnimationFrame(function frame(now) {
        if (!start) start = was = now;
        const dt = Math.min(0.04, Math.max(0, now - was) / 1000), age = (now - start) / 1000;
        was = now;
        if (age > 3.2 || !canvas.isConnected) return canvas.remove();
        c.clearRect(0, 0, W, H);
        c.globalAlpha = Math.min(1, Math.max(0, (3.2 - age) / 0.7));
        for (const b of bits) {
            b.vx *= 1 - 1.6 * dt; b.vy = b.vy * (1 - 1.6 * dt) + 950 * dt;        // air slows it, gravity pulls it down
            b.x += b.vx * dt; b.y += b.vy * dt; b.turn += b.spin * dt; b.flip += 8 * dt;
            c.save(); c.translate(b.x, b.y); c.rotate(b.turn); c.scale(1, Math.cos(b.flip)); c.fillStyle = b.color; c.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); c.restore();
        }
        requestAnimationFrame(frame);
    });
}
