// Dibujo compartido de la tarjeta: arco de estrellas (sellos) y código QR.
(function () {
  const starPath = (cx, cy, R) => {
    const r = R * 0.42; let d = '';
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R;
      d += (i ? 'L' : 'M') + (cx + rr * Math.cos(a)).toFixed(2) + ' ' + (cy + rr * Math.sin(a)).toFixed(2);
    }
    return d + 'Z';
  };
  // arco como el de la bandera de Venezuela; una estrella por compra
  function stars(goal, stamps, opts) {
    opts = opts || {};
    const W = 320, H = 132, cx = W / 2, cy = 172, R = 136;
    const span = Math.min(124, 40 + goal * 11), a0 = 90 + span / 2;
    const size = Math.max(9, Math.min(17, 150 / goal));
    let s = `<svg class="cstars" viewBox="0 0 ${W} ${H}" role="img" aria-label="${stamps} de ${goal} sellos">
      <defs><radialGradient id="sg" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#fff6c8"/><stop offset=".55" stop-color="${opts.accent || '#ffc93c'}"/><stop offset="1" stop-color="#e59b00"/></radialGradient>
      <filter id="glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
    for (let i = 0; i < goal; i++) {
      const t = goal === 1 ? 0.5 : i / (goal - 1), a = (a0 - t * span) * Math.PI / 180;
      const x = cx + R * Math.cos(a), y = cy - R * Math.sin(a);
      const on = i < stamps, isNew = opts.newIndex === i;
      s += `<path class="st${on ? ' on' : ''}${isNew ? ' pop' : ''}" style="transform-origin:${x.toFixed(1)}px ${y.toFixed(1)}px" d="${starPath(x, y, size)}"
        fill="${on ? 'url(#sg)' : 'none'}" stroke="${on ? '#fff3b0' : '#ffffff55'}" stroke-width="${on ? 1 : 1.6}" stroke-linejoin="round" ${on ? 'filter="url(#glow)"' : ''}/>`;
    }
    return s + '</svg>';
  }
  function qr(text) {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }
  const QR_PREFIX = 'CLUB1:';
  const tokenFromScan = raw => {
    raw = (raw || '').trim();
    if (raw.startsWith(QR_PREFIX)) return raw.slice(QR_PREFIX.length);
    try { const u = new URL(raw); return u.searchParams.get('t'); } catch { return null; }
  };
  window.ClubCard = { stars, qr, QR_PREFIX, tokenFromScan };
})();
