export function setGradAngle(n, a) {
  n.angle = a; if (!n.p0 || !n.p1) return;
  const r = a * Math.PI / 180, dx = Math.sin(r), dy = -Math.cos(r);
  if (n.type === 'linear') { const mx = (n.p0[0] + n.p1[0]) / 2, my = (n.p0[1] + n.p1[1]) / 2, l = Math.hypot(n.p1[0] - n.p0[0], n.p1[1] - n.p0[1]) / 2; n.p0 = [mx - dx * l, my - dy * l]; n.p1 = [mx + dx * l, my + dy * l]; }
  else { const l = Math.hypot(n.p1[0] - n.p0[0], n.p1[1] - n.p0[1]); n.p1 = [n.p0[0] + dx * l, n.p0[1] + dy * l]; }
}
