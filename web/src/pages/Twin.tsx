import { useEffect, useRef, useState } from 'react';
import { LuUpload, LuLayers, LuTrash2, LuEye, LuBox } from 'react-icons/lu';
import { useApi, useAuth, toast } from '../lib/hooks';
import { post, patch, del, errMsg, fmtDT } from '../lib/api';
import { Badge, Btn, Card, Loading, Modal, PageHead, Progress } from '../ui';

type V3 = [number, number, number];
interface MeshData { verts: V3[]; faces: number[][] }

const COL: Record<string, string> = { available: '#34d399', occupied: '#22d3ee', cleaning: '#fbbf24', maintenance: '#64748b', reserved: '#a78bfa', in_use: '#fb7185', free: '#34d399' };
const RISK: Record<string, string> = { high: '#fb7185', medium: '#fbbf24' };
const FLOORS = [{ n: 1, label: 'Ground · ED & Theatres' }, { n: 2, label: 'Floor 2 · Wards' }, { n: 3, label: 'Floor 3 · Critical care' }, { n: 4, label: 'Floor 4 · Women & Children' }];
const W = 10, D = 5.4, GAP = 1.9;

function normalizeMesh(rawVerts: V3[], rawFaces: number[][]): MeshData {
  if (!rawVerts.length) return { verts: [], faces: [] };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, y, z] of rawVerts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-4);
  const s = 9.2 / span;
  const verts: V3[] = rawVerts.map(([x, y, z]) => [(x - cx) * s, (y - minY) * s - 0.3, (z - cz) * s]);
  const maxFaces = 3500;
  const step = Math.max(1, Math.floor(rawFaces.length / maxFaces));
  const faces = step === 1 ? rawFaces : rawFaces.filter((_, i) => i % step === 0).slice(0, maxFaces);
  return { verts, faces };
}

function parseObj(text: string): MeshData {
  const verts: V3[] = [], faces: number[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const p = line.slice(2).trim().split(/\s+/);
      const x = parseFloat(p[0]), y = parseFloat(p[1]), z = parseFloat(p[2]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) verts.push([x, y, z]);
    } else if (line.startsWith('f ')) {
      const idx = line.slice(2).trim().split(/\s+/).map((tok) => {
        const n = parseInt(tok.split('/')[0], 10);
        return n < 0 ? verts.length + n : n - 1;
      }).filter((n) => Number.isInteger(n) && n >= 0 && n < verts.length);
      for (let i = 1; i + 1 < idx.length; i++) faces.push([idx[0], idx[i], idx[i + 1]]);
    }
  }
  return normalizeMesh(verts, faces);
}

function parseStl(b64: string): MeshData {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const header = new TextDecoder().decode(bytes.slice(0, 80));
  const verts: V3[] = [], faces: number[][] = [];
  if (header.trimStart().startsWith('solid') && bytes.length < 4_000_000 && bin.includes('facet')) {
    const txt = new TextDecoder().decode(bytes);
    let tri: number[] = [];
    for (const raw of txt.split(/\r?\n/)) {
      const l = raw.trim();
      if (l.startsWith('vertex ')) {
        const p = l.slice(7).trim().split(/\s+/);
        const x = parseFloat(p[0]), y = parseFloat(p[2] ?? p[1]), z = parseFloat(p[1] ?? p[2]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          tri.push(verts.length);
          verts.push([x, y, z]);
          if (tri.length === 3) { faces.push(tri); tri = []; }
        }
      }
    }
    if (faces.length) return normalizeMesh(verts, faces);
  }
  if (bytes.length >= 84) {
    const dv = new DataView(bytes.buffer);
    const triCount = Math.min(dv.getUint32(80, true), Math.floor((bytes.length - 84) / 50));
    const step = Math.max(1, Math.floor(triCount / 3500));
    for (let i = 0; i < triCount; i += step) {
      const off = 84 + i * 50 + 12;
      const base = verts.length;
      for (let k = 0; k < 3; k++) {
        const vo = off + k * 12;
        verts.push([dv.getFloat32(vo, true), dv.getFloat32(vo + 8, true), dv.getFloat32(vo + 4, true)]);
      }
      faces.push([base, base + 1, base + 2]);
    }
  }
  return normalizeMesh(verts, faces);
}

export function Twin() {
  const { data: d, error, loading, reload } = useApi<any>('/api/twin', { poll: 20000 });
  const renderAsset = useApi<any>(d?.active_render?.id ? `/api/twin/render?id=${d.active_render.id}` : null);
  const rendersList = useApi<any>('/api/twin/renders');
  const [floor, setFloor] = useState(0), { go, can } = useAuth();
  const isAdmin = can('twin:admin');
  const cv = useRef<HTMLCanvasElement>(null), data = useRef<any>(null), sel = useRef(0);
  const cam = useRef({ yaw: 0.5, pitch: 0.8, zoom: 1, drag: false, lx: 0, ly: 0, auto: true });
  const [tip, setTip] = useState<any>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [hideRender, setHideRender] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const meshRef = useRef<MeshData | null>(null);
  const renderMetaRef = useRef<any>(null);

  data.current = d; sel.current = floor;
  const activeMeta = d?.active_render ?? null;
  renderMetaRef.current = hideRender ? null : activeMeta;

  useEffect(() => {
    imgRef.current = null;
    meshRef.current = null;
    const r = renderAsset.data?.render;
    if (!r || !r.data_base64) return;
    if (r.kind === 'image') {
      const im = new Image();
      im.onload = () => { imgRef.current = im; };
      im.src = `data:${r.mime};base64,${r.data_base64}`;
    } else if (r.kind === 'obj') {
      try { meshRef.current = parseObj(atob(r.data_base64)); } catch {}
    } else if (r.kind === 'stl') {
      try { meshRef.current = parseStl(r.data_base64); } catch {}
    }
  }, [renderAsset.data?.render?.id, renderAsset.data?.render?.sha256]);

  useEffect(() => {
    const c = cv.current; if (!c) return; const ctx = c.getContext('2d'); if (!ctx) return; let raf = 0, boxes: any[] = [], hits: { x: number; y: number; info: any }[] = [], t = 0;
    const dpr = Math.min(2, devicePixelRatio || 1), fit = () => { const r = c.getBoundingClientRect(); c.width = r.width * dpr; c.height = r.height * dpr; }; fit(); const ro = new ResizeObserver(fit); ro.observe(c);
    const proj = (p: V3, lift: number): [number, number, number] => { const k = cam.current, w = c.width / dpr, h = c.height / dpr; const x = p[0], y = p[1] + lift - 2.6, z = p[2]; const x1 = x * Math.cos(k.yaw) - z * Math.sin(k.yaw), z1 = x * Math.sin(k.yaw) + z * Math.cos(k.yaw); const y2 = y * Math.cos(k.pitch) - z1 * Math.sin(k.pitch), z2 = y * Math.sin(k.pitch) + z1 * Math.cos(k.pitch); const f = 16 / (16 + z2), s = Math.min(w / 17, h / 11) * k.zoom * 0.95; return [w / 2 + x1 * s * f, h / 2 - y2 * s * f, z2]; };
    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [0, 3, 7, 4], [1, 2, 6, 5]];
    const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: string, alpha: number, lift: number) => { const hx = sx / 2, hz = sz / 2; const c8: V3[] = [[cx - hx, cy, cz - hz], [cx + hx, cy, cz - hz], [cx + hx, cy, cz + hz], [cx - hx, cy, cz + hz], [cx - hx, cy + sy, cz - hz], [cx + hx, cy + sy, cz - hz], [cx + hx, cy + sy, cz + hz], [cx - hx, cy + sy, cz + hz]]; const P = c8.map((p) => proj(p, lift)); const depth = proj([cx, cy + sy / 2, cz], lift)[2]; boxes.push({ P, color, alpha, depth }); return P; };
    const hex2rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const drawBoxes = () => { boxes.sort((a, b) => b.depth - a.depth); for (const b of boxes) { const [r, g, bl] = hex2rgb(b.color); faces.forEach((f, fi) => { const p = f.map((i) => b.P[i]); const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]); if (area <= 0) return; const sh = fi === 1 ? 1.15 : fi < 4 ? 0.72 : 0.5; ctx.fillStyle = `rgba(${Math.min(255, r * sh)},${Math.min(255, g * sh)},${Math.min(255, bl * sh)},${b.alpha})`; ctx.strokeStyle = `rgba(255,255,255,${0.12 * b.alpha})`; ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); p.slice(1).forEach((q) => ctx.lineTo(q[0], q[1])); ctx.closePath(); ctx.fill(); ctx.stroke(); }); } boxes = []; };
    const drawUploadedMesh = (mesh: MeshData, rm: any) => {
      const sc = rm?.scale ?? 1, al = rm?.opacity ?? 0.85;
      const pv = mesh.verts.map(([x, y, z]) => proj([x * sc, y * sc, z * sc], 0));
      const tris: { p: [number, number, number][]; depth: number; shade: number }[] = [];
      for (const f of mesh.faces) {
        const p0 = pv[f[0]], p1 = pv[f[1]], p2 = pv[f[2]];
        if (!p0 || !p1 || !p2) continue;
        const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        if (area <= 0.1) continue;
        const shade = Math.min(1.15, Math.max(0.45, 0.7 + ((p0[1] - p2[1]) / 180)));
        tris.push({ p: [p0, p1, p2], depth: (p0[2] + p1[2] + p2[2]) / 3, shade });
      }
      tris.sort((a, b) => b.depth - a.depth);
      for (const tr of tris) {
        ctx.fillStyle = `rgba(${Math.round(56 * tr.shade)},${Math.round(145 * tr.shade)},${Math.round(215 * tr.shade)},${al * 0.42})`;
        ctx.strokeStyle = `rgba(125,211,252,${al * 0.45})`;
        ctx.lineWidth = 0.6;
        ctx.beginPath(); ctx.moveTo(tr.p[0][0], tr.p[0][1]); ctx.lineTo(tr.p[1][0], tr.p[1][1]); ctx.lineTo(tr.p[2][0], tr.p[2][1]); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
    };
    const drawUploadedImage = (im: HTMLImageElement, rm: any, w: number, h: number) => {
      const sc = (rm?.scale ?? 1) * cam.current.zoom;
      const aspect = im.width / (im.height || 1);
      const targetH = Math.min(h * 0.92, (w * 0.92) / aspect) * sc;
      const targetW = targetH * aspect;
      ctx.save();
      ctx.globalAlpha = rm?.opacity ?? 0.85;
      ctx.drawImage(im, (w - targetW) / 2, (h - targetH) / 2, targetW, targetH);
      ctx.restore();
    };
    const wardPos = (fi: number, wi: number, n: number) => { const w = (W - 0.6) / n; return { cx: -W / 2 + 0.3 + w * (wi + 0.5), w: w - 0.25 }; };
    const frame = () => {
      t += 0.016; const k = cam.current; if (k.auto && !k.drag && !matchMedia('(prefers-reduced-motion: reduce)').matches) k.yaw += 0.0035;
      const w = c.width / dpr, h = c.height / dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); hits = [];
      const rm = renderMetaRef.current;
      if (rm && imgRef.current && rm.mode === 'backdrop') drawUploadedImage(imgRef.current, rm, w, h);
      if (rm && meshRef.current && rm.mode === 'backdrop') drawUploadedMesh(meshRef.current, rm);
      const D0 = data.current; if (D0) {
        const labels: { p: [number, number, number]; text: string; a: number }[] = [], s = sel.current;
        const lifts = FLOORS.map((_, i) => (s > 0 && i + 1 > s ? 2.3 : 0)), alphaOf = (i: number) => (s === 0 || s === i + 1 ? 1 : 0.22) * (rm?.mode === 'focus' ? 0.38 : 1);
        const floorWards = (n: number) => D0.wards.filter((x: any) => x.floor === n);
        FLOORS.forEach((F, fi) => {
          const y0 = fi * GAP, lift = lifts[fi], a = alphaOf(fi);
          box(0, y0 - 0.22, 0, W, 0.22, D, '#1e2a5a', 0.85 * a, lift); labels.push({ p: [-W / 2, y0, D / 2 + 0.2], text: F.label, a });
          if (F.n === 1) {
            D0.ed_rooms.forEach((r: any, i: number) => { const col = i % 7, row = Math.floor(i / 7), x = -W / 2 + 0.6 + col * 0.78, z = -D / 2 + 0.7 + row * 1.0; const P = box(x, y0, z, 0.62, 0.34, 0.8, r.visit_id ? '#fb7185' : '#34d399', a * 0.95, lift); if (a > 0.2) { const q = proj([x, y0 + 0.34, z], lift); hits.push({ x: q[0], y: q[1], info: { title: `ED · ${r.name}`, sub: r.visit_id ? 'Occupied' : 'Free' } }); } void P; });
            labels.push({ p: [-W / 2 + 0.6, y0 + 0.5, -D / 2 + 0.2], text: `Emergency · ${D0.ed_waiting} waiting`, a });
            D0.theatres.forEach((th: any, i: number) => { const x = 1.9 + (i % 3) * 1.15, z = -D / 2 + 0.9 + Math.floor(i / 3) * 1.4; box(x, y0, z, 0.95, 0.42, 1.0, COL[th.status] || '#64748b', a, lift); const q = proj([x, y0 + 0.42, z], lift); if (a > 0.2) hits.push({ x: q[0], y: q[1], info: { title: th.name, sub: `${th.status.replace('_', ' ')}${th.procedure_name ? ' · ' + th.procedure_name : ''}` } }); });
            const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
            D0.ambulances.forEach((am: any, i: number) => { const dist = 1.2 + am.eta_min * 0.18, x = -W / 2 + 0.6 + i * 1.2, z = D / 2 + dist; const q = proj([x, y0 + 0.2, z], lift), pr = reducedMotion ? 4.5 : 4 + Math.sin(t * 5 + i) * 1.5; ctx.fillStyle = 'rgba(251,113,133,.35)'; ctx.beginPath(); ctx.arc(q[0], q[1], pr * 2.2, 0, 7); ctx.fill(); ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(q[0], q[1], pr, 0, 7); ctx.fill(); hits.push({ x: q[0], y: q[1], info: { title: am.callsign, sub: `ETA ${am.eta_min} min · ESI ${am.esi_est}` } }); });
          } else {
            const ws = floorWards(F.n);
            ws.forEach((wd: any, wi: number) => {
              const { cx, w: bw } = wardPos(fi, wi, ws.length); box(cx, y0, 0, bw, 0.08, D - 1.1, '#2a3a7a', 0.5 * a, lift); labels.push({ p: [cx, y0 + 0.12, -D / 2 + 0.25], text: wd.name, a });
              const n = wd.beds.length, cols = Math.max(2, Math.round(Math.sqrt(n * (bw / (D - 1.6))))), rows = Math.ceil(n / cols), cw = bw / cols, rh = (D - 1.5) / rows;
              wd.beds.forEach((b: any, i: number) => { const x = cx - bw / 2 + cw * (i % cols + 0.5), z = -(D - 1.5) / 2 + rh * (Math.floor(i / cols) + 0.5) + 0.1, col = b.status === 'occupied' && RISK[b.risk] ? RISK[b.risk] : COL[b.status] || '#64748b'; box(x, y0 + 0.08, z, cw * 0.62, 0.26, rh * 0.62, col, a, lift); if (a > 0.2) { const q = proj([x, y0 + 0.34, z], lift); hits.push({ x: q[0], y: q[1], info: { title: b.label, sub: `${b.status}${b.isolation ? ' · isolation' : ''}${b.risk && b.risk !== 'none' && b.risk !== 'low' ? ' · NEWS2 ' + b.risk : ''}` } }); } });
            });
          }
        });
        D0.moves.slice(0, 14).forEach((m: any, i: number) => { const wd = D0.wards.find((x: any) => x.id === m.to); if (!wd) return; const fi = FLOORS.findIndex((f) => f.n === wd.floor), ws = floorWards(wd.floor), wi = ws.findIndex((x: any) => x.id === wd.id); const { cx } = wardPos(fi, wi, ws.length); const p = ((t * 0.18 + i * 0.173) % 1), ez: V3 = [-W / 2 + 1.2, 0.5, 0.4], wz: V3 = [cx, fi * GAP + 0.5, 0];
          const x = ez[0] + (wz[0] - ez[0]) * Math.min(1, p / 0.5), y = ez[1] + (wz[1] - ez[1]) * Math.max(0, (p - 0.3) / 0.7), z = ez[2] * (1 - p); const q = proj([x, y, z], lifts[fi]); ctx.fillStyle = `rgba(${m.kind === 'transfer' ? '167,139,250' : '103,232,249'},${1 - Math.abs(p - 0.5)})`; ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(q[0], q[1], 3.4, 0, 7); ctx.fill(); ctx.shadowBlur = 0; });
        drawBoxes();
        if (rm && imgRef.current && (rm.mode === 'overlay' || rm.mode === 'focus')) drawUploadedImage(imgRef.current, rm, w, h);
        if (rm && meshRef.current && (rm.mode === 'overlay' || rm.mode === 'focus')) drawUploadedMesh(meshRef.current, rm);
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

  const reloadAll = () => { reload(); renderAsset.reload(); rendersList.reload(); };

  return <><PageHead title="Hospital Digital Twin" sub="Live 3D model of beds, wards, theatres, ED, patient movement & uploaded 3D campus hyper-renders">
    {activeMeta && <Btn size="sm" onClick={() => setHideRender(!hideRender)}><LuEye /> {hideRender ? 'Show hyper-render' : 'Hide hyper-render'}</Btn>}
    <Btn size="sm" onClick={() => { cam.current.auto = !cam.current.auto; }}>Toggle auto-rotate</Btn>
    {isAdmin && <Btn size="sm" variant="primary" onClick={() => setUploadOpen(true)}><LuUpload /> Upload 3D Hyper Render</Btn>}
  </PageHead>
    <Loading loading={loading && !d} error={error}>{d && <div className="grid g32"><Card tilt={false} style={{ padding: 10, position: 'relative' }}>
      {activeMeta && !hideRender && (
        <div className="row between" style={{ padding: '4px 8px 8px', fontSize: 12 }}>
          <span className="row gap8"><LuLayers size={14} style={{ color: 'var(--cobalt)' }} /> <b>{activeMeta.label}</b> <span className="mute mono">{activeMeta.kind.toUpperCase()} · {activeMeta.mode} · {Math.round(activeMeta.opacity * 100)}%</span></span>
          <span className="mute" style={{ fontSize: 11 }}>Uploaded by {activeMeta.uploaded_by}</span>
        </div>
      )}
      <canvas ref={cv} className="twin" aria-label="3D hospital digital twin" />{tip && <div className="tip" style={{ left: tip.x + 14, top: tip.y + 10 }}><b>{tip.title}</b><div className="mute">{tip.sub}</div></div>}
      <div className="legend" style={{ padding: '10px 6px 2px' }}>{Object.entries({ Available: '#34d399', Occupied: '#22d3ee', 'NEWS2 medium': '#fbbf24', 'NEWS2 high': '#fb7185', Cleaning: '#fbbf24', Reserved: '#a78bfa', Maintenance: '#64748b' }).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}<span>● moving dots = admissions / transfers (24 h)</span></div></Card>
      <div className="col"><Card title="Floors"><div className="col gap8"><button className={`chip ${floor === 0 ? 'on' : ''}`} onClick={() => setFloor(0)}>Whole building</button>{FLOORS.map((f) => <button key={f.n} className={`chip ${floor === f.n ? 'on' : ''}`} onClick={() => setFloor(f.n)}>{f.label}</button>)}</div></Card>
        <Card title="Wards">{d.wards.map((w: any) => { const beds = w.beds ?? [], occ = beds.filter((b: any) => b.status === 'occupied').length, pct = beds.length ? Math.round((occ / beds.length) * 100) : 0; return <div key={w.id} style={{ marginBottom: 10 }}><div className="row between" style={{ fontSize: 12.5 }}><span>{w.name}</span><span className="mute">{occ}/{beds.length}</span></div><Progress pct={pct} tone={pct >= 92 ? 'crit' : pct >= 80 ? 'warn' : undefined} /></div>; })}
          <div className="row wrap gap8"><Badge tone="warn">{d.awaiting} ED awaiting beds</Badge><Badge tone="info">{d.ambulances.length} ambulances inbound</Badge></div>{can('radar:view') && <Btn size="sm" style={{ marginTop: 10 }} onClick={() => go('radar')}>Open Predictive Radar</Btn>}</Card></div></div>}</Loading>
    {uploadOpen && isAdmin && <RenderManagerModal renders={rendersList.data?.renders ?? []} activeId={activeMeta?.id} onDone={reloadAll} onClose={() => setUploadOpen(false)} />}
  </>;
}

function RenderManagerModal({ renders, activeId, onDone, onClose }: { renders: any[]; activeId?: number; onDone: () => void; onClose: () => void }) {
  const [label, setLabel] = useState('Main Campus Hyper-Render');
  const [mode, setMode] = useState<'backdrop' | 'overlay' | 'focus'>('backdrop');
  const [opacity, setOpacity] = useState(0.85);
  const [scale, setScale] = useState(1.0);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) { setErr('Select a 3D hyper-render file first'); return; }
    if (file.size > 8_500_000) { setErr('File must be under 8.5 MB'); return; }
    setBusy(true); setErr('');
    try {
      const b64 = await new Promise<string>((res, rej) => {
        const rd = new FileReader();
        rd.onload = () => res(String(rd.result || ''));
        rd.onerror = () => rej(new Error('Failed to read file'));
        rd.readAsDataURL(file);
      });
      await post('/api/twin/render', {
        label: label.trim() || file.name,
        filename: file.name,
        mime: file.type || 'application/octet-stream',
        mode,
        opacity,
        scale,
        data_base64: b64,
      });
      toast('3D Hyper Render uploaded and applied to Digital Twin');
      onDone();
      onClose();
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
    }
  };

  const activate = async (id: number, patchBody: any, msg: string) => {
    setBusy(true);
    try { await patch(`/api/twin/render/${id}`, patchBody); toast(msg); onDone(); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const remove = async (id: number) => {
    setBusy(true);
    try { await del(`/api/twin/render/${id}`); toast('Hyper-render removed'); onDone(); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  return <Modal title="Hospital 3D Hyper-Render Manager" onClose={onClose} wide>
    <form className="col" onSubmit={upload}>
      <div className="mute" style={{ fontSize: 12.5 }}>
        Restricted to <b>Hospital Administrators</b> and <b>Super Administrators</b>. Supports 3D CAD meshes (<code>.obj</code>, <code>.stl</code>) and high-resolution architectural renders (<code>.png</code>, <code>.jpg</code>, <code>.webp</code>, <code>.gltf</code>, <code>.glb</code> up to 8.5 MB).
      </div>
      <div className="grid g2">
        <label className="f">Render Title
          <input value={label} onChange={(e) => setLabel(e.target.value)} required maxLength={100} placeholder="e.g. Surgical Tower 3D Hyper-Render" />
        </label>
        <label className="f">Display Mode
          <select value={mode} onChange={(e) => setMode(e.target.value as any)}>
            <option value="backdrop">Backdrop + Live Bed Telemetry</option>
            <option value="overlay">Overlay on 3D Structural Grid</option>
            <option value="focus">Hyper-Render Focus (Subtle Telemetry)</option>
          </select>
        </label>
        <label className="f">Opacity ({Math.round(opacity * 100)}%)
          <input type="range" min={0.2} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
        </label>
        <label className="f">Scale ({scale.toFixed(2)}x)
          <input type="range" min={0.5} max={2} step={0.05} value={scale} onChange={(e) => setScale(Number(e.target.value))} />
        </label>
      </div>
      <label className="f">3D Hyper-Render File (.obj, .stl, .png, .jpg, .webp, .gltf, .glb)
        <input type="file" accept=".obj,.stl,.png,.jpg,.jpeg,.webp,.gltf,.glb" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Btn type="button" onClick={onClose}>Close</Btn>
        <Btn type="submit" variant="primary" busy={busy}><LuUpload /> Upload & Activate</Btn>
      </div>
    </form>

    {renders.length > 0 && (
      <div style={{ borderTop: '1px solid var(--line)', marginTop: 16, paddingTop: 12 }}>
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Uploaded Campus Renders ({renders.length})</div>
        <div className="stack" style={{ maxHeight: 200, overflow: 'auto' }}>
          {renders.map((r: any) => (
            <div key={r.id} className="row between" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
              <div>
                <div className="row gap8">
                  <LuBox size={14} />
                  <b>{r.label}</b>
                  {r.id === activeId && <Badge tone="ok">active</Badge>}
                  <Badge tone="info">{r.kind}</Badge>
                </div>
                <div className="mute" style={{ fontSize: 11.5 }}>{r.filename} · {(r.size_bytes / 1024).toFixed(1)} KB · {fmtDT(r.created_at)} by {r.uploaded_by}</div>
              </div>
              <div className="row gap4">
                {r.id !== activeId && <Btn size="sm" onClick={() => activate(r.id, { active: true }, 'Render activated')}>Activate</Btn>}
                <Btn size="sm" variant="danger" onClick={() => remove(r.id)} aria-label={`Delete ${r.label}`}><LuTrash2 /></Btn>
              </div>
            </div>
          ))}
        </div>
      </div>
    )}
  </Modal>;
}
