import { useEffect, useRef, useState } from 'react';
import { useApi, useAuth } from '../lib/hooks';
import { Badge, Btn, Card, Loading, PageHead, Progress } from '../ui';

type V3 = [number, number, number];
const COL: Record<string, string> = { available: '#34d399', occupied: '#22d3ee', cleaning: '#fbbf24', maintenance: '#64748b', reserved: '#a78bfa', in_use: '#fb7185', free: '#34d399' };
const RISK: Record<string, string> = { high: '#fb7185', medium: '#fbbf24' };
const FLOORS = [{ n: 1, label: 'Ground · ED & Theatres' }, { n: 2, label: 'Floor 2 · Wards' }, { n: 3, label: 'Floor 3 · Critical care' }, { n: 4, label: 'Floor 4 · Women & Children' }];
const W = 10, D = 5.4, GAP = 1.9;

export function Twin() {
  const { data: d, error, loading } = useApi<any>('/api/twin', { poll: 20000 }), [floor, setFloor] = useState(0), { go, can } = useAuth();
  const cv = useRef<HTMLCanvasElement>(null), data = useRef<any>(null), sel = useRef(0), cam = useRef({ yaw: 0.5, pitch: 0.8, zoom: 1, drag: false, lx: 0, ly: 0, auto: true }), [tip, setTip] = useState<any>(null);
  data.current = d; sel.current = floor;
  useEffect(() => {
    const c = cv.current; if (!c) return; const ctx = c.getContext('2d'); if (!ctx) return; let raf = 0, boxes: any[] = [], hits: { x: number; y: number; info: any }[] = [], t = 0;
    const dpr = Math.min(2, devicePixelRatio || 1), fit = () => { const r = c.getBoundingClientRect(); c.width = r.width * dpr; c.height = r.height * dpr; }; fit(); const ro = new ResizeObserver(fit); ro.observe(c);
    const proj = (p: V3, lift: number): [number, number, number] => { const k = cam.current, w = c.width / dpr, h = c.height / dpr; const x = p[0] - 0, y = p[1] + lift - 2.6, z = p[2]; const x1 = x * Math.cos(k.yaw) - z * Math.sin(k.yaw), z1 = x * Math.sin(k.yaw) + z * Math.cos(k.yaw); const y2 = y * Math.cos(k.pitch) - z1 * Math.sin(k.pitch), z2 = y * Math.sin(k.pitch) + z1 * Math.cos(k.pitch); const f = 16 / (16 + z2), s = Math.min(w / 17, h / 11) * k.zoom * 0.95; return [w / 2 + x1 * s * f, h / 2 - y2 * s * f, z2]; };
    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [0, 3, 7, 4], [1, 2, 6, 5]];
    const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: string, alpha: number, lift: number) => { const hx = sx / 2, hz = sz / 2; const c8: V3[] = [[cx - hx, cy, cz - hz], [cx + hx, cy, cz - hz], [cx + hx, cy, cz + hz], [cx - hx, cy, cz + hz], [cx - hx, cy + sy, cz - hz], [cx + hx, cy + sy, cz - hz], [cx + hx, cy + sy, cz + hz], [cx - hx, cy + sy, cz + hz]]; const P = c8.map((p) => proj(p, lift)); const depth = proj([cx, cy + sy / 2, cz], lift)[2]; boxes.push({ P, color, alpha, depth }); return P; };
    const hex2rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const drawBoxes = () => { boxes.sort((a, b) => b.depth - a.depth); for (const b of boxes) { const [r, g, bl] = hex2rgb(b.color); faces.forEach((f, fi) => { const p = f.map((i) => b.P[i]); const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]); if (area <= 0) return; const sh = fi === 1 ? 1.15 : fi < 4 ? 0.72 : 0.5; ctx.fillStyle = `rgba(${Math.min(255, r * sh)},${Math.min(255, g * sh)},${Math.min(255, bl * sh)},${b.alpha})`; ctx.strokeStyle = `rgba(255,255,255,${0.12 * b.alpha})`; ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); p.slice(1).forEach((q) => ctx.lineTo(q[0], q[1])); ctx.closePath(); ctx.fill(); ctx.stroke(); }); } boxes = []; };
    const wardPos = (fi: number, wi: number, n: number) => { const w = (W - 0.6) / n; return { cx: -W / 2 + 0.3 + w * (wi + 0.5), w: w - 0.25 }; };
    const frame = () => {
      t += 0.016; const k = cam.current; if (k.auto && !k.drag && !matchMedia('(prefers-reduced-motion: reduce)').matches) k.yaw += 0.0035;
      const w = c.width / dpr, h = c.height / dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); hits = [];
      const D0 = data.current; if (D0) {
        const labels: { p: [number, number, number]; text: string; a: number }[] = [], s = sel.current;
        const lifts = FLOORS.map((_, i) => (s > 0 && i + 1 > s ? 2.3 : 0)), alphaOf = (i: number) => (s === 0 || s === i + 1 ? 1 : 0.22);
        const floorWards = (n: number) => D0.wards.filter((x: any) => x.floor === n);
        FLOORS.forEach((F, fi) => {
          const y0 = fi * GAP, lift = lifts[fi], a = alphaOf(fi);
          box(0, y0 - 0.22, 0, W, 0.22, D, '#1e2a5a', 0.85 * a, lift); labels.push({ p: [-W / 2, y0, D / 2 + 0.2], text: F.label, a });
          if (F.n === 1) {
            D0.ed_rooms.forEach((r: any, i: number) => { const col = i % 7, row = Math.floor(i / 7), x = -W / 2 + 0.6 + col * 0.78, z = -D / 2 + 0.7 + row * 1.0; const P = box(x, y0, z, 0.62, 0.34, 0.8, r.visit_id ? '#fb7185' : '#34d399', a * 0.95, lift); if (a > 0.5) { const q = proj([x, y0 + 0.34, z], lift); hits.push({ x: q[0], y: q[1], info: { title: `ED · ${r.name}`, sub: r.visit_id ? 'Occupied' : 'Free' } }); } void P; });
            labels.push({ p: [-W / 2 + 0.6, y0 + 0.5, -D / 2 + 0.2], text: `Emergency · ${D0.ed_waiting} waiting`, a });
            D0.theatres.forEach((th: any, i: number) => { const x = 1.9 + (i % 3) * 1.15, z = -D / 2 + 0.9 + Math.floor(i / 3) * 1.4; box(x, y0, z, 0.95, 0.42, 1.0, COL[th.status] || '#64748b', a, lift); const q = proj([x, y0 + 0.42, z], lift); if (a > 0.5) hits.push({ x: q[0], y: q[1], info: { title: th.name, sub: `${th.status.replace('_', ' ')}${th.procedure_name ? ' · ' + th.procedure_name : ''}` } }); });
            const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
            D0.ambulances.forEach((am: any, i: number) => { const dist = 1.2 + am.eta_min * 0.18, x = -W / 2 + 0.6 + i * 1.2, z = D / 2 + dist; const q = proj([x, y0 + 0.2, z], lift), pr = reducedMotion ? 4.5 : 4 + Math.sin(t * 5 + i) * 1.5; ctx.fillStyle = 'rgba(251,113,133,.35)'; ctx.beginPath(); ctx.arc(q[0], q[1], pr * 2.2, 0, 7); ctx.fill(); ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(q[0], q[1], pr, 0, 7); ctx.fill(); hits.push({ x: q[0], y: q[1], info: { title: am.callsign, sub: `ETA ${am.eta_min} min · ESI ${am.esi_est}` } }); });
          } else {
            const ws = floorWards(F.n);
            ws.forEach((wd: any, wi: number) => {
              const { cx, w: bw } = wardPos(fi, wi, ws.length); box(cx, y0, 0, bw, 0.08, D - 1.1, '#2a3a7a', 0.5 * a, lift); labels.push({ p: [cx, y0 + 0.12, -D / 2 + 0.25], text: wd.name, a });
              const n = wd.beds.length, cols = Math.max(2, Math.round(Math.sqrt(n * (bw / (D - 1.6))))), rows = Math.ceil(n / cols), cw = bw / cols, rh = (D - 1.5) / rows;
              wd.beds.forEach((b: any, i: number) => { const x = cx - bw / 2 + cw * (i % cols + 0.5), z = -(D - 1.5) / 2 + rh * (Math.floor(i / cols) + 0.5) + 0.1, col = b.status === 'occupied' && RISK[b.risk] ? RISK[b.risk] : COL[b.status] || '#64748b'; box(x, y0 + 0.08, z, cw * 0.62, 0.26, rh * 0.62, col, a, lift); if (a > 0.5) { const q = proj([x, y0 + 0.34, z], lift); hits.push({ x: q[0], y: q[1], info: { title: b.label, sub: `${b.status}${b.isolation ? ' · isolation' : ''}${b.risk && b.risk !== 'none' && b.risk !== 'low' ? ' · NEWS2 ' + b.risk : ''}` } }); } });
            });
          }
        });
        // patient movement particles: ED → ward
        D0.moves.slice(0, 14).forEach((m: any, i: number) => { const wd = D0.wards.find((x: any) => x.id === m.to); if (!wd) return; const fi = FLOORS.findIndex((f) => f.n === wd.floor), ws = floorWards(wd.floor), wi = ws.findIndex((x: any) => x.id === wd.id); const { cx } = wardPos(fi, wi, ws.length); const p = ((t * 0.18 + i * 0.173) % 1), ez: V3 = [-W / 2 + 1.2, 0.5, 0.4], wz: V3 = [cx, fi * GAP + 0.5, 0];
          const ph = p < 0.35 ? [ez[0] + (cx - ez[0]) * (p / 0.35) * 0, ez[1], ez[2]] : null; void ph; const x = ez[0] + (wz[0] - ez[0]) * Math.min(1, p / 0.5), y = ez[1] + (wz[1] - ez[1]) * Math.max(0, (p - 0.3) / 0.7), z = ez[2] * (1 - p); const q = proj([x, y, z], lifts[fi]); ctx.fillStyle = `rgba(${m.kind === 'transfer' ? '167,139,250' : '103,232,249'},${1 - Math.abs(p - 0.5)})`; ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(q[0], q[1], 3.4, 0, 7); ctx.fill(); ctx.shadowBlur = 0; });
        drawBoxes();
        ctx.font = '11px ui-sans-serif,system-ui'; labels.forEach((l) => { const q = proj(l.p, lifts[Math.max(0, Math.round(l.p[1] / GAP - 0.01))] ?? 0); ctx.fillStyle = `rgba(200,215,255,${0.85 * l.a})`; ctx.fillText(l.text, q[0], q[1]); });
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const rect = () => c.getBoundingClientRect();
    const down = (e: PointerEvent) => { cam.current.drag = true; cam.current.lx = e.clientX; cam.current.ly = e.clientY; c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => { const k = cam.current; if (k.drag) { k.yaw += (e.clientX - k.lx) * 0.008; k.pitch = Math.max(0.15, Math.min(1.35, k.pitch + (e.clientY - k.ly) * 0.006)); k.lx = e.clientX; k.ly = e.clientY; k.auto = false; setTip(null); return; } const r = rect(), x = e.clientX - r.left, y = e.clientY - r.top; let best: any = null, bd = 14; for (const h of hits) { const dd = Math.hypot(h.x - x, h.y - y); if (dd < bd) { bd = dd; best = h; } } setTip(best ? { x: best.x, y: best.y, ...best.info } : null); };
    const up = () => { cam.current.drag = false; }; const wheel = (e: WheelEvent) => { e.preventDefault(); cam.current.zoom = Math.max(0.6, Math.min(2, cam.current.zoom * (e.deltaY > 0 ? 0.92 : 1.08))); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('wheel', wheel, { passive: false });
    return () => { cancelAnimationFrame(raf); ro.disconnect(); c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('wheel', wheel); };
  }, [!!d]);
  return <><PageHead title="Hospital Digital Twin" sub="Live 3D model of beds, wards, theatres, ED and patient movement · drag to rotate, scroll to zoom, hover for detail"><Btn size="sm" onClick={() => { cam.current.auto = !cam.current.auto; }}>Toggle auto-rotate</Btn></PageHead>
    <Loading loading={loading && !d} error={error}>{d && <div className="grid g32"><Card tilt={false} style={{ padding: 10, position: 'relative' }}>
      <canvas ref={cv} className="twin" aria-label="3D hospital digital twin" />{tip && <div className="tip" style={{ left: tip.x + 14, top: tip.y + 10 }}><b>{tip.title}</b><div className="mute">{tip.sub}</div></div>}
      <div className="legend" style={{ padding: '10px 6px 2px' }}>{Object.entries({ Available: '#34d399', Occupied: '#22d3ee', 'NEWS2 medium': '#fbbf24', 'NEWS2 high': '#fb7185', Cleaning: '#fbbf24', Reserved: '#a78bfa', Maintenance: '#64748b' }).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}<span>● moving dots = admissions / transfers (24 h)</span></div></Card>
      <div className="col"><Card title="Floors"><div className="col gap8"><button className={`chip ${floor === 0 ? 'on' : ''}`} onClick={() => setFloor(0)}>Whole building</button>{FLOORS.map((f) => <button key={f.n} className={`chip ${floor === f.n ? 'on' : ''}`} onClick={() => setFloor(f.n)}>{f.label}</button>)}</div></Card>
        <Card title="Wards">{d.wards.map((w: any) => { const beds = w.beds ?? [], occ = beds.filter((b: any) => b.status === 'occupied').length, pct = beds.length ? Math.round((occ / beds.length) * 100) : 0; return <div key={w.id} style={{ marginBottom: 10 }}><div className="row between" style={{ fontSize: 12.5 }}><span>{w.name}</span><span className="mute">{occ}/{beds.length}</span></div><Progress pct={pct} tone={pct >= 92 ? 'crit' : pct >= 80 ? 'warn' : undefined} /></div>; })}
          <div className="row wrap gap8"><Badge tone="warn">{d.awaiting} ED awaiting beds</Badge><Badge tone="info">{d.ambulances.length} ambulances inbound</Badge></div>{can('radar:view') && <Btn size="sm" style={{ marginTop: 10 }} onClick={() => go('radar')}>Open Predictive Radar</Btn>}</Card></div></div>}</Loading></>;
}
