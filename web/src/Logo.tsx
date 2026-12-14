import { useEffect, useRef } from 'react';

export function Logo({ size = 34 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 64 64" aria-label="AURELIA by Abuya"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22d3ee" /><stop offset="1" stopColor="#8b5cf6" /></linearGradient></defs>
    <path d="M32 5 54 18v28L32 59 10 46V18z" fill="rgba(34,211,238,.08)" stroke="url(#lg)" strokeWidth="2.6" strokeLinejoin="round" />
    <path d="M20 45 32 17l12 28M25 36h14" fill="none" stroke="url(#lg)" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" /><circle cx="32" cy="17" r="3.2" fill="#fff" /><circle cx="32" cy="5" r="2.4" fill="#22d3ee" /><circle cx="54" cy="46" r="2.4" fill="#8b5cf6" /><circle cx="10" cy="46" r="2.4" fill="#22d3ee" /></svg>;
}

type V = [number, number, number];
interface Shape { nodes: V[]; edges: [number, number][] }
const ease = (t: number) => 1 - Math.pow(1 - t, 4);
const hexRing = (z: number) => Array.from({ length: 6 }, (_, i) => [Math.cos((Math.PI / 3) * i + Math.PI / 6), Math.sin((Math.PI / 3) * i + Math.PI / 6), z] as V);
// Shape 0 — the "A" of AURELIA built from a connected lattice
const A_NODES: V[] = [[0, -0.95, 0]];
for (let i = 1; i <= 5; i++) A_NODES.push([-0.85 * (i / 5), -0.95 + 1.85 * (i / 5), i % 2 ? 0.16 : -0.16]);
for (let i = 1; i <= 5; i++) A_NODES.push([0.85 * (i / 5), -0.95 + 1.85 * (i / 5), i % 2 ? -0.16 : 0.16]);
[-0.5, -0.25, 0, 0.25, 0.5].forEach((x, i) => A_NODES.push([x, 0.28, i % 2 ? 0.12 : -0.12]));
A_NODES.push([0, -0.35, 0.55], [0, 0.62, -0.55], [0, 0.28, 0.6], [0, -0.7, -0.4]);
const A_EDGES: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [0, 6], [6, 7], [7, 8], [8, 9], [9, 10], [11, 12], [12, 13], [13, 14], [14, 15], [3, 11], [8, 15], [0, 16], [16, 18], [18, 13], [17, 13], [17, 5], [17, 10], [19, 0], [19, 13], [2, 7], [16, 3], [16, 8]];
// Shape 1 — hex prism + medical cross
const HEX_NODES: V[] = [...hexRing(0.38), ...hexRing(-0.38), [0, 0.62, 0], [0, -0.62, 0], [0.62, 0, 0], [-0.62, 0, 0], [0, 0, 0], [0, 0, 0.7], [0, 0, -0.7], [0, 0.2, 0.2]];
const HEX_EDGES: [number, number][] = []; for (let i = 0; i < 6; i++) HEX_EDGES.push([i, (i + 1) % 6], [6 + i, 6 + ((i + 1) % 6)], [i, 6 + i]); for (const c of [12, 13, 14, 15]) HEX_EDGES.push([16, c]); HEX_EDGES.push([16, 17], [16, 18], [16, 19]);
// Shape 2 — double helix (data / DNA)
const HEL_NODES: V[] = []; for (let i = 0; i < 9; i++) { const th = i * 0.8, y = -0.95 + i * 0.2375; HEL_NODES.push([Math.cos(th) * 0.7, y, Math.sin(th) * 0.7]); } for (let i = 0; i < 9; i++) { const th = i * 0.8 + Math.PI, y = -0.95 + i * 0.2375; HEL_NODES.push([Math.cos(th) * 0.7, y, Math.sin(th) * 0.7]); } HEL_NODES.push([0, 0, 0], [0, -1.05, 0], [0, 1.05, 0]); // 21 nodes
const HEL_EDGES: [number, number][] = []; for (let i = 0; i < 8; i++) HEL_EDGES.push([i, i + 1], [9 + i, 10 + i]); for (let i = 0; i < 9; i += 1) HEL_EDGES.push([i, 9 + i]); HEL_EDGES.push([4, 18], [13, 18], [0, 20], [9, 20], [8, 19], [17, 19]);
const fit = (n: V[], to: number) => { const o = n.slice(0, to); while (o.length < to) o.push(n[o.length % n.length]); return o; };
const COUNT = 21;
export const SHAPES: Shape[] = [{ nodes: fit(A_NODES, COUNT), edges: A_EDGES }, { nodes: fit(HEX_NODES, COUNT), edges: HEX_EDGES }, { nodes: fit(HEL_NODES, COUNT), edges: HEL_EDGES }];
export const morphLogo = () => window.dispatchEvent(new Event('au-morph'));

/** AURELIA's original 3D logo: a living lattice that assembles into an "A", then morphs (A → hex-cross → helix) on every navigation. Canvas 2D projection — no WebGL dependency. */
export function Logo3D({ size = 280, intro = false, cycleMs = 0, reactToNav = false, onSettled, mini = false }: { size?: number; intro?: boolean; cycleMs?: number; reactToNav?: boolean; onSettled?: () => void; mini?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, ctx = cv.getContext('2d')!, dpr = Math.min(2, devicePixelRatio || 1); cv.width = size * dpr; cv.height = size * dpr; ctx.scale(dpr, dpr);
    const rnd = (a: number) => { const x = Math.sin(a * 999.7) * 10000; return x - Math.floor(x); };
    const scatter: V[] = SHAPES[0].nodes.map((_, i) => [(rnd(i) - 0.5) * 5, (rnd(i + 40) - 0.5) * 5, (rnd(i + 80) - 0.5) * 5]);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cur = 0, prev = 0, from: V[] = intro && !reduce ? scatter : SHAPES[0].nodes, mt = intro && !reduce ? 0 : 1, stagger = intro && !reduce, raf = 0, last = performance.now(), settled = false; const t0 = last;
    let aimX = 0, aimY = 0, ptrX = 0, ptrY = 0;
    const pos: V[] = from.map((v) => [...v] as V);
    const morphTo = (n: number) => { if (mt < 0.6) return; from = pos.map((v) => [...v] as V); prev = cur; cur = n % SHAPES.length; mt = 0; stagger = false; };
    const onNav = () => morphTo(cur + 1); if (reactToNav) window.addEventListener('au-morph', onNav);
    const onMove = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); aimX = ((e.clientX - r.left) / r.width - 0.5) * 1.1; aimY = ((e.clientY - r.top) / r.height - 0.5) * 0.7; };
    const onLeave = () => { aimX = 0; aimY = 0; };
    const onClick = () => { morphTo(cur + 1); };
    cv.addEventListener('pointermove', onMove); cv.addEventListener('pointerleave', onLeave); cv.addEventListener('click', onClick);
    const timer = cycleMs ? setInterval(() => morphTo(cur + 1), cycleMs) : 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now; const t = (now - t0) / 1000;
      ptrX += (aimX - ptrX) * Math.min(1, dt * 8); ptrY += (aimY - ptrY) * Math.min(1, dt * 8);
      mt = Math.min(1, mt + dt / (stagger ? 2.6 : 1.15));
      const tgt = SHAPES[cur].nodes;
      for (let i = 0; i < COUNT; i++) { const k = stagger ? ease(Math.max(0, Math.min(1, (mt * 2.6 - 0.1 - i * 0.045) / 1.3))) : ease(mt); for (let a = 0; a < 3; a++) pos[i][a] = from[i][a] + (tgt[i][a] - from[i][a]) * k; }
      if (stagger && mt >= 1 && !settled) { settled = true; stagger = false; onSettled?.(); }
      const flip = mt < 1 && !stagger ? Math.sin(Math.PI * mt) * Math.PI * 0.9 : 0, yaw = (reduce ? 0.3 : Math.sin(t * 0.6) * 0.55) + flip + ptrX, pitch = 0.16 + Math.sin(t * 0.45) * 0.07 - ptrY;
      const s = size * (mini ? 0.33 : 0.3);
      const P = pos.map((n, i) => { const x1 = n[0] * Math.cos(yaw) + n[2] * Math.sin(yaw), z1 = -n[0] * Math.sin(yaw) + n[2] * Math.cos(yaw), y2 = n[1] * Math.cos(pitch) - z1 * Math.sin(pitch), z2 = n[1] * Math.sin(pitch) + z1 * Math.cos(pitch), f = 3.2 / (3.2 + z2); return { x: size / 2 + x1 * s * f, y: size / 2 + y2 * s * f, z: z2, f, k: stagger ? ease(Math.max(0, Math.min(1, (mt * 2.6 - 0.1 - i * 0.045) / 1.3))) : 1 }; });
      ctx.clearRect(0, 0, size, size);
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2); g.addColorStop(0, 'rgba(34,211,238,.18)'); g.addColorStop(0.6, 'rgba(139,92,246,.06)'); g.addColorStop(1, 'transparent'); ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
      ctx.lineCap = 'round';
      const drawEdges = (E: [number, number][], alphaMul: number, tag: number) => { if (alphaMul <= 0.01) return; E.forEach(([a, b], ei) => { const A = P[a], B = P[b]; if (!A || !B) return; const d = (A.z + B.z) / 2, al = (0.3 + 0.55 * (1 - (d + 1.2) / 2.4)) * Math.min(A.k, B.k) * alphaMul; const gr = ctx.createLinearGradient(A.x, A.y, B.x, B.y); gr.addColorStop(0, `rgba(34,211,238,${al})`); gr.addColorStop(1, `rgba(139,92,246,${al})`); ctx.strokeStyle = gr; ctx.lineWidth = (mini ? 1.2 : 1.7) * (tag === 0 && ei < 10 ? 1.5 : 1); ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
        const p = (t * 0.55 + ei * 0.37) % 1; if (!reduce && !mini && p < 0.5) { const q = p * 2; ctx.fillStyle = `rgba(255,255,255,${Math.min(1, al * 1.8)})`; ctx.beginPath(); ctx.arc(A.x + (B.x - A.x) * q, A.y + (B.y - A.y) * q, 1.7, 0, 7); ctx.fill(); } }); };
      if (mt < 1 && !stagger) { drawEdges(SHAPES[prev].edges, 1 - ease(mt), prev); drawEdges(SHAPES[cur].edges, ease(mt), cur); } else drawEdges(SHAPES[cur].edges, 1, cur);
      [...P.keys()].sort((i, j) => P[j].z - P[i].z).forEach((i) => { const p = P[i], hot = i === 0 || i === 13, r = (hot ? 4.6 : 3) * p.f * (size / 260) * (mini ? 1.5 : 1); const gl = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4); gl.addColorStop(0, hot ? 'rgba(255,255,255,.95)' : i % 2 ? 'rgba(34,211,238,.75)' : 'rgba(139,92,246,.7)'); gl.addColorStop(1, 'transparent'); ctx.globalAlpha = p.k; ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(p.x, p.y, r * 4, 0, 7); ctx.fill(); ctx.fillStyle = hot ? '#fff' : i % 2 ? '#67e8f9' : '#c4b5fd'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill(); ctx.globalAlpha = 1; });
      if (!reduce || mt < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame); if (reduce) onSettled?.();
    return () => { cancelAnimationFrame(raf); clearInterval(timer); window.removeEventListener('au-morph', onNav); cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerleave', onLeave); cv.removeEventListener('click', onClick); };
  }, [size, intro, cycleMs, reactToNav, mini]);
  return <canvas ref={ref} style={{ width: size, height: size, flex: 'none', cursor: 'pointer' }} role="img" aria-label="AURELIA by Abuya animated 3D logo" />;
}
export const Wordmark = ({ big }: { big?: boolean }) => <div className="wm"><b style={big ? { fontSize: 44 } : undefined}>AURELIA</b><span>by <em>Abuya</em></span></div>;

export function StarField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, ctx = cv.getContext('2d')!; let w = 0, h = 0, raf = 0, mx = 0, my = 0;
    const resize = () => { w = cv.width = innerWidth; h = cv.height = innerHeight; }; resize(); addEventListener('resize', resize);
    const S = Array.from({ length: 110 }, () => ({ x: Math.random(), y: Math.random(), z: Math.random() * 0.9 + 0.1, v: Math.random() * 0.00006 + 0.00001 }));
    const mv = (e: PointerEvent) => { mx = e.clientX / w - 0.5; my = e.clientY / h - 0.5; }; addEventListener('pointermove', mv);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const draw = () => { ctx.clearRect(0, 0, w, h); for (const s of S) { s.y = (s.y + s.v * s.z * 16) % 1; const x = s.x * w - mx * 40 * s.z, y = s.y * h - my * 40 * s.z; ctx.fillStyle = `rgba(${s.z > 0.6 ? '34,211,238' : '167,139,250'},${0.25 + s.z * 0.5})`; ctx.beginPath(); ctx.arc(x, y, s.z * 1.6, 0, 7); ctx.fill(); }
      ctx.strokeStyle = 'rgba(139,92,246,.07)'; for (let i = 0; i < S.length; i += 3) for (let j = i + 3; j < S.length; j += 7) { const a = S[i], b = S[j], d = Math.hypot((a.x - b.x) * w, (a.y - b.y) * h); if (d < 140) { ctx.beginPath(); ctx.moveTo(a.x * w - mx * 40 * a.z, a.y * h - my * 40 * a.z); ctx.lineTo(b.x * w - mx * 40 * b.z, b.y * h - my * 40 * b.z); ctx.stroke(); } }
      if (!reduce) raf = requestAnimationFrame(draw); };
    draw(); return () => { cancelAnimationFrame(raf); removeEventListener('resize', resize); removeEventListener('pointermove', mv); };
  }, []);
  return <canvas ref={ref} className="bg" aria-hidden="true" />;
}
