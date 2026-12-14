import { useEffect, useRef, useState } from 'react';
import { LuUpload, LuLayers, LuTrash2, LuEye, LuBox, LuSlidersHorizontal, LuRotateCcw, LuMapPin } from 'react-icons/lu';
import { useApi, useAuth, toast } from '../lib/hooks';
import { post, patch, del, errMsg, fmtDT } from '../lib/api';
import { Badge, Btn, Card, Loading, Modal, PageHead, Progress, Tabs } from '../ui';

type V3 = [number, number, number];
interface MeshData { verts: V3[]; faces: number[][] }
interface ZoneMap { floor?: number; x?: number; z?: number; scale?: number }
interface TwinMapping { zones?: Record<string, ZoneMap> }

const COL: Record<string, string> = { available: '#34d399', occupied: '#22d3ee', cleaning: '#fbbf24', maintenance: '#64748b', reserved: '#a78bfa', in_use: '#fb7185', free: '#34d399' };
const RISK: Record<string, string> = { high: '#fb7185', medium: '#fbbf24' };
const FLOORS = [{ n: 1, label: 'Ground · ED & Theatres' }, { n: 2, label: 'Floor 2 · Wards' }, { n: 3, label: 'Floor 3 · Critical care' }, { n: 4, label: 'Floor 4 · Women & Children' }];
const W = 10, D = 5.4, GAP = 1.9;

function b64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function normalizeMesh(rawVerts: V3[], rawFaces: number[][]): MeshData {
  if (!rawVerts.length) return { verts: [], faces: [] };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, y, z] of rawVerts) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return { verts: [], faces: [] };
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

function parseStl(bytes: Uint8Array): MeshData {
  const header = new TextDecoder().decode(bytes.slice(0, 80));
  const verts: V3[] = [], faces: number[][] = [];
  let hasNull = false;
  for (let i = 0; i < Math.min(bytes.length, 4096); i++) if (bytes[i] === 0) { hasNull = true; break; }
  if (!hasNull && header.trimStart().startsWith('solid') && bytes.length < 4_500_000) {
    const txt = new TextDecoder().decode(bytes);
    if (txt.includes('facet') && txt.includes('vertex')) {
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
  }
  if (bytes.length >= 84) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = Math.min(dv.getUint32(80, true), Math.floor((bytes.length - 84) / 50));
    const step = Math.max(1, Math.floor(triCount / 3500));
    for (let i = 0; i < triCount; i += step) {
      const off = 84 + i * 50 + 12;
      if (off + 36 > bytes.length) break;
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

function parseGltfJson(gltf: any, binChunk?: Uint8Array): MeshData {
  const buffers: Uint8Array[] = (gltf?.buffers ?? []).map((b: any, idx: number) => {
    if (idx === 0 && !b?.uri && binChunk) return binChunk;
    if (typeof b?.uri === 'string' && b.uri.startsWith('data:')) {
      const comma = b.uri.indexOf(',');
      if (comma > -1) return b64ToBytes(b.uri.slice(comma + 1));
    }
    return new Uint8Array(0);
  });
  const accessors = gltf?.accessors ?? [];
  const views = gltf?.bufferViews ?? [];
  const verts: V3[] = [], faces: number[][] = [];

  for (const mesh of gltf?.meshes ?? []) {
    for (const prim of mesh?.primitives ?? []) {
      const posIdx = prim?.attributes?.POSITION;
      if (posIdx === undefined) continue;
      const posAcc = accessors[posIdx];
      const posView = views[posAcc?.bufferView];
      const posBuf = buffers[posView?.buffer ?? 0];
      if (!posAcc || !posView || !posBuf?.length) continue;

      const stride = posView.byteStride || 12;
      const start = (posView.byteOffset || 0) + (posAcc.byteOffset || 0);
      const dv = new DataView(posBuf.buffer, posBuf.byteOffset, posBuf.byteLength);
      const base = verts.length;
      for (let i = 0; i < posAcc.count; i++) {
        const o = start + i * stride;
        if (o + 12 > posBuf.byteLength) break;
        verts.push([dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)]);
      }

      if (prim.indices !== undefined) {
        const idxAcc = accessors[prim.indices];
        const idxView = views[idxAcc?.bufferView];
        const idxBuf = buffers[idxView?.buffer ?? 0];
        if (!idxAcc || !idxView || !idxBuf?.length) continue;
        const idv = new DataView(idxBuf.buffer, idxBuf.byteOffset, idxBuf.byteLength);
        const io = (idxView.byteOffset || 0) + (idxAcc.byteOffset || 0);
        const comp = idxAcc.componentType;
        const readIdx = (k: number) => comp === 5121 ? idv.getUint8(io + k) : comp === 5123 ? idv.getUint16(io + k * 2, true) : idv.getUint32(io + k * 4, true);
        const elemSize = comp === 5121 ? 1 : comp === 5123 ? 2 : 4;
        const maxCount = Math.min(idxAcc.count, Math.floor((idxBuf.byteLength - io) / elemSize));
        for (let k = 0; k + 2 < maxCount; k += 3) {
          faces.push([base + readIdx(k), base + readIdx(k + 1), base + readIdx(k + 2)]);
        }
      } else {
        for (let k = 0; k + 2 < posAcc.count; k += 3) faces.push([base + k, base + k + 1, base + k + 2]);
      }
    }
  }
  return normalizeMesh(verts, faces);
}

function parseGlb(bytes: Uint8Array): MeshData {
  if (bytes.length < 20) throw new Error('GLB file too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('Invalid GLB magic header');
  let off = 12, jsonObj: any = null, binChunk: Uint8Array | undefined;
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    off += 8;
    if (off + len > bytes.length) break;
    const slice = bytes.subarray(off, off + len);
    if (type === 0x4E4F534A) jsonObj = JSON.parse(new TextDecoder().decode(slice));
    else if (type === 0x004E4942) binChunk = slice;
    off += len;
  }
  if (!jsonObj) throw new Error('GLB JSON chunk missing');
  return parseGltfJson(jsonObj, binChunk);
}

function decodeRenderAsset(kind: string, mime: string, b64: string): Promise<{ img?: HTMLImageElement; mesh?: MeshData; summary: string }> {
  return new Promise((resolve, reject) => {
    try {
      if (kind === 'image') {
        const im = new Image();
        im.onload = () => resolve({ img: im, summary: `${im.width}×${im.height}px image` });
        im.onerror = () => reject(new Error('Image asset failed to decode'));
        im.src = `data:${mime};base64,${b64.replace(/^data:[^;]+;base64,/, '')}`;
        return;
      }
      const bytes = b64ToBytes(b64);
      let mesh: MeshData;
      if (kind === 'obj') mesh = parseObj(new TextDecoder().decode(bytes));
      else if (kind === 'stl') mesh = parseStl(bytes);
      else if (kind === 'gltf') mesh = parseGltfJson(JSON.parse(new TextDecoder().decode(bytes)));
      else if (kind === 'glb') mesh = parseGlb(bytes);
      else throw new Error(`Unsupported render format: ${kind}`);
      if (!mesh.verts.length || !mesh.faces.length) throw new Error('3D model contains no renderable triangles');
      resolve({ mesh, summary: `${mesh.verts.length.toLocaleString()} vertices · ${mesh.faces.length.toLocaleString()} triangles` });
    } catch (e: any) {
      reject(new Error(e?.message || 'Failed to parse 3D hyper-render'));
    }
  });
}

export function Twin() {
  const { data: d, error, loading, reload } = useApi<any>('/api/twin', { poll: 20000 });
  const activeId = d?.active_render?.id ?? null;
  const renderAsset = useApi<any>(activeId ? `/api/twin/render?id=${activeId}` : null);
  const { go, can } = useAuth();
  const isAdmin = can('twin:admin');
  const rendersList = useApi<any>(isAdmin ? '/api/twin/renders' : null);

  const [floor, setFloor] = useState(0);
  const cv = useRef<HTMLCanvasElement>(null), data = useRef<any>(null), sel = useRef(0);
  const cam = useRef({ yaw: 0.5, pitch: 0.8, zoom: 1, drag: false, lx: 0, ly: 0, auto: true });
  const [tip, setTip] = useState<any>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hideRender, setHideRender] = useState(false);
  const [renderInfo, setRenderInfo] = useState('');
  const [renderErr, setRenderErr] = useState('');
  const [draftMeta, setDraftMeta] = useState<any>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const meshRef = useRef<MeshData | null>(null);
  const renderMetaRef = useRef<any>(null);

  data.current = d; sel.current = floor;
  const activeMeta = d?.active_render ?? null;
  const effectiveMeta = hideRender ? null : (draftMeta ?? activeMeta);
  renderMetaRef.current = effectiveMeta;

  useEffect(() => {
    imgRef.current = null;
    meshRef.current = null;
    setRenderInfo('');
    setRenderErr('');
    const r = renderAsset.data?.render;
    if (!r || !r.data_base64) return;
    let cancelled = false;
    decodeRenderAsset(r.kind, r.mime, r.data_base64)
      .then((res) => {
        if (cancelled) return;
        imgRef.current = res.img ?? null;
        meshRef.current = res.mesh ?? null;
        setRenderInfo(res.summary);
      })
      .catch((e: any) => {
        if (cancelled) return;
        setRenderErr(e?.message || 'Unable to decode 3D hyper-render');
      });
    return () => { cancelled = true; };
  }, [renderAsset.data?.render?.id, renderAsset.data?.render?.sha256]);

  useEffect(() => {
    const c = cv.current; if (!c) return; const ctx = c.getContext('2d'); if (!ctx) return;
    let raf = 0, boxes: any[] = [], hits: { x: number; y: number; info: any }[] = [], t = 0;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const fit = () => { const r = c.getBoundingClientRect(); c.width = r.width * dpr; c.height = r.height * dpr; };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(c);

    const proj = (p: V3, lift: number): [number, number, number] => {
      const k = cam.current, w = c.width / dpr, h = c.height / dpr;
      const x = p[0], y = p[1] + lift - 2.6, z = p[2];
      const x1 = x * Math.cos(k.yaw) - z * Math.sin(k.yaw), z1 = x * Math.sin(k.yaw) + z * Math.cos(k.yaw);
      const y2 = y * Math.cos(k.pitch) - z1 * Math.sin(k.pitch), z2 = y * Math.sin(k.pitch) + z1 * Math.cos(k.pitch);
      const f = 16 / (16 + z2), s = Math.min(w / 17, h / 11) * k.zoom * 0.95;
      return [w / 2 + x1 * s * f, h / 2 - y2 * s * f, z2];
    };
    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [0, 3, 7, 4], [1, 2, 6, 5]];
    const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: string, alpha: number, lift: number) => {
      const hx = sx / 2, hz = sz / 2;
      const c8: V3[] = [[cx - hx, cy, cz - hz], [cx + hx, cy, cz - hz], [cx + hx, cy, cz + hz], [cx - hx, cy, cz + hz], [cx - hx, cy + sy, cz - hz], [cx + hx, cy + sy, cz - hz], [cx + hx, cy + sy, cz + hz], [cx - hx, cy + sy, cz + hz]];
      const P = c8.map((p) => proj(p, lift));
      const depth = proj([cx, cy + sy / 2, cz], lift)[2];
      boxes.push({ P, color, alpha, depth });
      return P;
    };
    const hex2rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const drawBoxes = () => {
      boxes.sort((a, b) => b.depth - a.depth);
      for (const b of boxes) {
        const [r, g, bl] = hex2rgb(b.color);
        faces.forEach((f, fi) => {
          const p = f.map((i) => b.P[i]);
          const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
          if (area <= 0) return;
          const sh = fi === 1 ? 1.15 : fi < 4 ? 0.72 : 0.5;
          ctx.fillStyle = `rgba(${Math.min(255, r * sh)},${Math.min(255, g * sh)},${Math.min(255, bl * sh)},${b.alpha})`;
          ctx.strokeStyle = `rgba(255,255,255,${0.12 * b.alpha})`;
          ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); p.slice(1).forEach((q) => ctx.lineTo(q[0], q[1])); ctx.closePath(); ctx.fill(); ctx.stroke();
        });
      }
      boxes = [];
    };

    const drawUploadedMesh = (mesh: MeshData, rm: any) => {
      const sc = rm?.scale ?? 1, al = rm?.opacity ?? 0.85;
      const ox = rm?.offset_x ?? 0, oy = rm?.offset_y ?? 0, oz = rm?.offset_z ?? 0;
      const rad = ((rm?.rotation_deg ?? 0) * Math.PI) / 180;
      const cosR = Math.cos(rad), sinR = Math.sin(rad);
      const tf = rm?.target_floor ? (rm.target_floor - 1) * GAP : 0;
      const s = sel.current;
      const lift = rm?.target_floor && s > 0 && rm.target_floor > s ? 2.3 : 0;

      const pv = mesh.verts.map(([vx, vy, vz]) => {
        const sx = vx * sc, sy = vy * sc, sz = vz * sc;
        const rx = sx * cosR - sz * sinR, rz = sx * sinR + sz * cosR;
        return proj([rx + ox, sy + oy + tf, rz + oz], lift);
      });
      const tris: { p: [number, number, number][]; depth: number; shade: number }[] = [];
      for (const f of mesh.faces) {
        const p0 = pv[f[0]], p1 = pv[f[1]], p2 = pv[f[2]];
        if (!p0 || !p1 || !p2) continue;
        const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        if (Math.abs(area) <= 0.05) continue;
        const shade = Math.min(1.18, Math.max(0.42, 0.72 + ((p0[1] - p2[1]) / 160)));
        tris.push({ p: [p0, p1, p2], depth: (p0[2] + p1[2] + p2[2]) / 3, shade });
      }
      tris.sort((a, b) => b.depth - a.depth);
      for (const tr of tris) {
        ctx.fillStyle = `rgba(${Math.round(56 * tr.shade)},${Math.round(145 * tr.shade)},${Math.round(215 * tr.shade)},${al * 0.44})`;
        ctx.strokeStyle = `rgba(125,211,252,${al * 0.48})`;
        ctx.lineWidth = 0.65;
        ctx.beginPath(); ctx.moveTo(tr.p[0][0], tr.p[0][1]); ctx.lineTo(tr.p[1][0], tr.p[1][1]); ctx.lineTo(tr.p[2][0], tr.p[2][1]); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
    };

    const drawUploadedImage = (im: HTMLImageElement, rm: any, w: number, h: number) => {
      const sc = (rm?.scale ?? 1) * cam.current.zoom;
      const aspect = im.width / (im.height || 1);
      const targetH = Math.min(h * 0.92, (w * 0.92) / aspect) * sc;
      const targetW = targetH * aspect;
      const ox = (rm?.offset_x ?? 0) * 18;
      const oy = -(rm?.offset_y ?? 0) * 18 + (rm?.offset_z ?? 0) * 8;
      const rad = ((rm?.rotation_deg ?? 0) * Math.PI) / 180;
      ctx.save();
      ctx.globalAlpha = rm?.opacity ?? 0.85;
      ctx.translate(w / 2 + ox, h / 2 + oy);
      ctx.rotate(rad);
      ctx.drawImage(im, -targetW / 2, -targetH / 2, targetW, targetH);
      ctx.restore();
    };

    const wardPos = (wi: number, n: number) => { const w = (W - 0.6) / n; return { cx: -W / 2 + 0.3 + w * (wi + 0.5), w: w - 0.25 }; };

    const frame = () => {
      t += 0.016; const k = cam.current; if (k.auto && !k.drag && !reducedMotion) k.yaw += 0.0035;
      const w = c.width / dpr, h = c.height / dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); hits = [];
      const rm = renderMetaRef.current;
      const zonesMap: Record<string, ZoneMap> = rm?.mapping?.zones ?? {};
      if (rm && imgRef.current && rm.mode === 'backdrop') drawUploadedImage(imgRef.current, rm, w, h);
      if (rm && meshRef.current && rm.mode === 'backdrop') drawUploadedMesh(meshRef.current, rm);
      const D0 = data.current;
      if (D0) {
        const labels: { p: [number, number, number]; text: string; a: number; floorIdx: number }[] = [], s = sel.current;
        const lifts = FLOORS.map((_, i) => (s > 0 && i + 1 > s ? 2.3 : 0));
        const alphaOf = (i: number) => (s === 0 || s === i + 1 ? 1 : 0.22) * (rm?.mode === 'focus' ? 0.38 : 1);
        const wardCoords: Record<number, { x: number; y: number; z: number; fi: number }> = {};

        FLOORS.forEach((F, fi) => {
          const y0 = fi * GAP, lift = lifts[fi], a = alphaOf(fi);
          box(0, y0 - 0.22, 0, W, 0.22, D, '#1e2a5a', 0.85 * a, lift);
          labels.push({ p: [-W / 2, y0, D / 2 + 0.2], text: F.label, a, floorIdx: fi });
        });

        // Emergency Dept (mapped or Ground Floor default)
        const edZm = zonesMap.ed ?? {};
        const edFi = (edZm.floor ?? 1) - 1, edY0 = edFi * GAP, edLift = lifts[edFi] ?? 0, edA = alphaOf(edFi);
        const edOx = edZm.x ?? 0, edOz = edZm.z ?? 0, edSc = edZm.scale ?? 1;
        D0.ed_rooms.forEach((r: any, i: number) => {
          const col = i % 7, row = Math.floor(i / 7);
          const x = (-W / 2 + 0.6 + col * 0.78) * edSc + edOx;
          const z = (-D / 2 + 0.7 + row * 1.0) * edSc + edOz;
          box(x, edY0, z, 0.62 * edSc, 0.34, 0.8 * edSc, r.visit_id ? '#fb7185' : '#34d399', edA * 0.95, edLift);
          if (edA > 0.2) { const q = proj([x, edY0 + 0.34, z], edLift); hits.push({ x: q[0], y: q[1], info: { title: `ED · ${r.name}`, sub: r.visit_id ? 'Occupied' : 'Free' } }); }
        });
        labels.push({ p: [(-W / 2 + 0.6) * edSc + edOx, edY0 + 0.5, (-D / 2 + 0.2) * edSc + edOz], text: `Emergency · ${D0.ed_waiting} waiting`, a: edA, floorIdx: edFi });

        // Operating Theatres (mapped or Ground Floor default)
        const thZm = zonesMap.theatres ?? {};
        const thFi = (thZm.floor ?? 1) - 1, thY0 = thFi * GAP, thLift = lifts[thFi] ?? 0, thA = alphaOf(thFi);
        const thOx = thZm.x ?? 0, thOz = thZm.z ?? 0, thSc = thZm.scale ?? 1;
        D0.theatres.forEach((th: any, i: number) => {
          const x = (1.9 + (i % 3) * 1.15) * thSc + thOx;
          const z = (-D / 2 + 0.9 + Math.floor(i / 3) * 1.4) * thSc + thOz;
          box(x, thY0, z, 0.95 * thSc, 0.42, 1.0 * thSc, COL[th.status] || '#64748b', thA, thLift);
          const q = proj([x, thY0 + 0.42, z], thLift);
          if (thA > 0.2) hits.push({ x: q[0], y: q[1], info: { title: th.name, sub: `${th.status.replace('_', ' ')}${th.procedure_name ? ' · ' + th.procedure_name : ''}` } });
        });

        // Inbound Ambulances
        D0.ambulances.forEach((am: any, i: number) => {
          const dist = 1.2 + am.eta_min * 0.18, x = -W / 2 + 0.6 + i * 1.2, z = D / 2 + dist;
          const q = proj([x, edY0 + 0.2, z], edLift), pr = reducedMotion ? 4.5 : 4 + Math.sin(t * 5 + i) * 1.5;
          ctx.fillStyle = 'rgba(251,113,133,.35)'; ctx.beginPath(); ctx.arc(q[0], q[1], pr * 2.2, 0, 7); ctx.fill();
          ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(q[0], q[1], pr, 0, 7); ctx.fill();
          hits.push({ x: q[0], y: q[1], info: { title: am.callsign, sub: `ETA ${am.eta_min} min · ESI ${am.esi_est}` } });
        });

        // Inpatient Wards (mapped or default floor grouping)
        const byFloor: Record<number, any[]> = { 1: [], 2: [], 3: [], 4: [] };
        D0.wards.forEach((wd: any) => {
          const zm = zonesMap[`ward_${wd.id}`];
          const targetF = zm?.floor ?? wd.floor;
          (byFloor[targetF] ??= []).push({ wd, zm });
        });

        Object.entries(byFloor).forEach(([fNumStr, list]) => {
          const fi = Number(fNumStr) - 1;
          if (fi < 0 || fi >= FLOORS.length) return;
          const y0 = fi * GAP, lift = lifts[fi] ?? 0, a = alphaOf(fi);
          list.forEach(({ wd, zm }, wi) => {
            const def = wardPos(wi, list.length);
            const bw = Math.max(1.2, def.w * (zm?.scale ?? 1));
            const bd = (D - 1.1) * (zm?.scale ?? 1);
            const cx = zm?.x !== undefined ? zm.x : def.cx;
            const cz = zm?.z !== undefined ? zm.z : 0;
            wardCoords[wd.id] = { x: cx, y: y0 + 0.5, z: cz, fi };
            box(cx, y0, cz, bw, 0.08, bd, '#2a3a7a', 0.5 * a, lift);
            labels.push({ p: [cx, y0 + 0.12, cz - bd / 2 + 0.15], text: wd.name, a, floorIdx: fi });
            const n = wd.beds.length, cols = Math.max(2, Math.round(Math.sqrt(n * (bw / Math.max(1, bd - 0.5))))), rows = Math.ceil(n / cols);
            const cw = bw / cols, rh = Math.max(0.4, (bd - 0.4) / rows);
            wd.beds.forEach((b: any, i: number) => {
              const x = cx - bw / 2 + cw * (i % cols + 0.5);
              const z = cz - (bd - 0.4) / 2 + rh * (Math.floor(i / cols) + 0.5) + 0.1;
              const col = b.status === 'occupied' && RISK[b.risk] ? RISK[b.risk] : COL[b.status] || '#64748b';
              box(x, y0 + 0.08, z, cw * 0.62, 0.26, rh * 0.62, col, a, lift);
              if (a > 0.2) {
                const q = proj([x, y0 + 0.34, z], lift);
                hits.push({ x: q[0], y: q[1], info: { title: b.label, sub: `${b.status}${b.isolation ? ' · isolation' : ''}${b.risk && b.risk !== 'none' && b.risk !== 'low' ? ' · NEWS2 ' + b.risk : ''}` } });
              }
            });
          });
        });

        D0.moves.slice(0, 14).forEach((m: any, i: number) => {
          const target = wardCoords[m.to]; if (!target) return;
          const fromPos: V3 = m.from === 'ED'
            ? [(-W / 2 + 1.2) * edSc + edOx, edY0 + 0.5, 0.4 + edOz]
            : wardCoords[m.from] ? [wardCoords[m.from].x, wardCoords[m.from].y, wardCoords[m.from].z] : [-W / 2 + 1.2, 0.5, 0.4];
          const p = ((t * 0.18 + i * 0.173) % 1);
          const x = fromPos[0] + (target.x - fromPos[0]) * Math.min(1, p / 0.5);
          const y = fromPos[1] + (target.y - fromPos[1]) * Math.max(0, (p - 0.3) / 0.7);
          const z = fromPos[2] + (target.z - fromPos[2]) * p;
          const q = proj([x, y, z], lifts[target.fi] ?? 0);
          ctx.fillStyle = `rgba(${m.kind === 'transfer' ? '167,139,250' : '103,232,249'},${1 - Math.abs(p - 0.5)})`;
          ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(q[0], q[1], 3.4, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        });
        drawBoxes();
        if (rm && imgRef.current && (rm.mode === 'overlay' || rm.mode === 'focus')) drawUploadedImage(imgRef.current, rm, w, h);
        if (rm && meshRef.current && (rm.mode === 'overlay' || rm.mode === 'focus')) drawUploadedMesh(meshRef.current, rm);
        ctx.font = '11px ui-sans-serif,system-ui';
        labels.forEach((l) => {
          const q = proj(l.p, lifts[l.floorIdx] ?? 0);
          ctx.fillStyle = `rgba(200,215,255,${0.85 * l.a})`;
          ctx.fillText(l.text, q[0], q[1]);
        });
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const rect = () => c.getBoundingClientRect();
    const down = (e: PointerEvent) => { cam.current.drag = true; cam.current.lx = e.clientX; cam.current.ly = e.clientY; c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      const k = cam.current;
      if (k.drag) { k.yaw += (e.clientX - k.lx) * 0.008; k.pitch = Math.max(0.15, Math.min(1.35, k.pitch + (e.clientY - k.ly) * 0.006)); k.lx = e.clientX; k.ly = e.clientY; k.auto = false; setTip(null); return; }
      const r = rect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let best: any = null, bd = 14;
      for (const h of hits) { const dd = Math.hypot(h.x - x, h.y - y); if (dd < bd) { bd = dd; best = h; } }
      setTip(best ? { x: Math.min(Math.max(12, best.x + 14), Math.max(12, r.width - 190)), y: Math.min(Math.max(12, best.y + 10), Math.max(12, r.height - 64)), ...best.info } : null);
    };
    const up = () => { cam.current.drag = false; };
    const wheel = (e: WheelEvent) => { e.preventDefault(); cam.current.zoom = Math.max(0.6, Math.min(2, cam.current.zoom * (e.deltaY > 0 ? 0.92 : 1.08))); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('wheel', wheel, { passive: false });
    return () => { cancelAnimationFrame(raf); ro.disconnect(); c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('wheel', wheel); };
  }, [!!d]);

  const reloadAll = async () => {
    await reload();
    if (isAdmin) rendersList.reload();
  };

  return <><PageHead title="Hospital Digital Twin" sub="Live 3D model of beds, wards, theatres, ED, patient movement & mapped campus 3D hyper-renders">
    {activeMeta && <Btn size="sm" onClick={() => setHideRender(!hideRender)}><LuEye /> {hideRender ? 'Show hyper-render' : 'Hide hyper-render'}</Btn>}
    <Btn size="sm" onClick={() => { cam.current.auto = !cam.current.auto; }}>Toggle auto-rotate</Btn>
    {isAdmin && <Btn size="sm" variant="primary" onClick={() => setSettingsOpen(true)}><LuSlidersHorizontal /> Twin Settings & 3D Hyper-Render</Btn>}
  </PageHead>
    <Loading loading={loading && !d} error={error}>{d && <div className="grid g32"><Card tilt={false} style={{ padding: 10, position: 'relative' }}>
      {effectiveMeta && (
        <div className="row between wrap gap8" style={{ padding: '4px 8px 8px', fontSize: 12 }}>
          <span className="row gap8 wrap">
            <LuLayers size={14} style={{ color: 'var(--cobalt)' }} />
            <b>{effectiveMeta.label}</b>
            <span className="mute mono">{effectiveMeta.kind.toUpperCase()} · {effectiveMeta.mode} · {Math.round((effectiveMeta.opacity ?? 0.85) * 100)}%</span>
            {renderInfo && <Badge tone="info">{renderInfo}</Badge>}
            {renderErr && <Badge tone="crit">{renderErr}</Badge>}
          </span>
          <span className="mute" style={{ fontSize: 11 }}>Uploaded by {effectiveMeta.uploaded_by}</span>
        </div>
      )}
      <canvas ref={cv} className="twin" aria-label="3D hospital digital twin" />{tip && <div className="tip" style={{ left: tip.x, top: tip.y }}><b>{tip.title}</b><div className="mute">{tip.sub}</div></div>}
      <div className="legend" style={{ padding: '10px 6px 2px' }}>{Object.entries({ Available: '#34d399', Occupied: '#22d3ee', 'NEWS2 medium': '#fbbf24', 'NEWS2 high': '#fb7185', Cleaning: '#fbbf24', Reserved: '#a78bfa', Maintenance: '#64748b' }).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}<span>● moving dots = admissions / transfers (24 h)</span></div></Card>
      <div className="col"><Card title="Floors"><div className="col gap8"><button className={`chip ${floor === 0 ? 'on' : ''}`} onClick={() => setFloor(0)}>Whole building</button>{FLOORS.map((f) => <button key={f.n} className={`chip ${floor === f.n ? 'on' : ''}`} onClick={() => setFloor(f.n)}>{f.label}</button>)}</div></Card>
        <Card title="Wards">{d.wards.map((w: any) => { const beds = w.beds ?? [], occ = beds.filter((b: any) => b.status === 'occupied').length, pct = beds.length ? Math.round((occ / beds.length) * 100) : 0; return <div key={w.id} style={{ marginBottom: 10 }}><div className="row between" style={{ fontSize: 12.5 }}><span>{w.name}</span><span className="mute">{occ}/{beds.length}</span></div><Progress pct={pct} tone={pct >= 92 ? 'crit' : pct >= 80 ? 'warn' : undefined} /></div>; })}
          <div className="row wrap gap8"><Badge tone="warn">{d.awaiting} ED awaiting beds</Badge><Badge tone="info">{d.ambulances.length} ambulances inbound</Badge></div>{can('radar:view') && <Btn size="sm" style={{ marginTop: 10 }} onClick={() => go('radar')}>Open Predictive Radar</Btn>}</Card></div></div>}</Loading>
    {settingsOpen && isAdmin && (
      <TwinSettingsModal
        activeMeta={activeMeta}
        wards={d?.wards ?? []}
        renders={rendersList.data?.renders ?? []}
        onPreview={setDraftMeta}
        onDone={reloadAll}
        onClose={() => { setDraftMeta(null); setSettingsOpen(false); }}
      />
    )}
  </>;
}

function TwinSettingsModal({ activeMeta, wards, renders, onPreview, onDone, onClose }: {
  activeMeta: any;
  wards: any[];
  renders: any[];
  onPreview: (m: any) => void;
  onDone: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState(activeMeta ? 'calibrate' : 'upload');
  const [label, setLabel] = useState('Main Campus Hyper-Render');
  const [mode, setMode] = useState<'backdrop' | 'overlay' | 'focus'>(activeMeta?.mode ?? 'backdrop');
  const [opacity, setOpacity] = useState<number>(activeMeta?.opacity ?? 0.85);
  const [scale, setScale] = useState<number>(activeMeta?.scale ?? 1.0);
  const [offsetX, setOffsetX] = useState<number>(activeMeta?.offset_x ?? 0);
  const [offsetY, setOffsetY] = useState<number>(activeMeta?.offset_y ?? 0);
  const [offsetZ, setOffsetZ] = useState<number>(activeMeta?.offset_z ?? 0);
  const [rotDeg, setRotDeg] = useState<number>(activeMeta?.rotation_deg ?? 0);
  const [targetFloor, setTargetFloor] = useState<number>(activeMeta?.target_floor ?? 0);
  const [zones, setZones] = useState<Record<string, ZoneMap>>(activeMeta?.mapping?.zones ?? {});
  const [file, setFile] = useState<File | null>(null);
  const [fileStatus, setFileStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!activeMeta) return;
    setMode(activeMeta.mode ?? 'backdrop');
    setOpacity(activeMeta.opacity ?? 0.85);
    setScale(activeMeta.scale ?? 1.0);
    setOffsetX(activeMeta.offset_x ?? 0);
    setOffsetY(activeMeta.offset_y ?? 0);
    setOffsetZ(activeMeta.offset_z ?? 0);
    setRotDeg(activeMeta.rotation_deg ?? 0);
    setTargetFloor(activeMeta.target_floor ?? 0);
    setZones(activeMeta.mapping?.zones ?? {});
  }, [activeMeta?.id]);

  useEffect(() => {
    if (!activeMeta) { onPreview(null); return; }
    onPreview({
      ...activeMeta,
      mode,
      opacity,
      scale,
      offset_x: offsetX,
      offset_y: offsetY,
      offset_z: offsetZ,
      rotation_deg: rotDeg,
      target_floor: targetFloor,
      mapping: { zones },
    });
  }, [activeMeta?.id, mode, opacity, scale, offsetX, offsetY, offsetZ, rotDeg, targetFloor, zones]);

  const handleFilePick = async (f: File | null) => {
    setFile(f);
    setFileStatus('');
    setErr('');
    if (!f) return;
    if (f.size > 8_500_000) { setErr('File exceeds 8.5 MB limit (note: Vercel serverless deployments support up to ~3 MB binary files).'); return; }
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    const kind = ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ? 'image' : ext === 'obj' ? 'obj' : ext === 'stl' ? 'stl' : ext === 'gltf' ? 'gltf' : ext === 'glb' ? 'glb' : '';
    if (!kind) { setErr('Unsupported format. Choose .obj, .stl, .gltf, .glb, .png, .jpg, or .webp'); return; }
    try {
      const b64 = await new Promise<string>((res, rej) => {
        const rd = new FileReader();
        rd.onload = () => res(String(rd.result || ''));
        rd.onerror = () => rej(new Error('Failed to read selected file'));
        rd.readAsDataURL(f);
      });
      const parsed = await decodeRenderAsset(kind, f.type || 'application/octet-stream', b64);
      setFileStatus(`Validated: ${parsed.summary}`);
    } catch (e: any) {
      setErr(e?.message || 'Unable to parse selected file');
    }
  };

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
        offset_x: offsetX,
        offset_y: offsetY,
        offset_z: offsetZ,
        rotation_deg: rotDeg,
        target_floor: targetFloor,
        mapping: { zones },
        data_base64: b64,
      });
      toast('3D Hyper-Render uploaded and mapped to Digital Twin');
      await onDone();
      setTab('calibrate');
      setFile(null);
      setFileStatus('');
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
    }
  };

  const saveCalibration = async () => {
    if (!activeMeta) return;
    setBusy(true); setErr('');
    try {
      await patch(`/api/twin/render/${activeMeta.id}`, {
        mode,
        opacity,
        scale,
        offset_x: offsetX,
        offset_y: offsetY,
        offset_z: offsetZ,
        rotation_deg: rotDeg,
        target_floor: targetFloor,
        mapping: { zones },
      });
      toast('Digital Twin calibration & zone mapping saved');
      await onDone();
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
    }
  };

  const activate = async (id: number, patchBody: any, msg: string) => {
    setBusy(true); setErr('');
    try { await patch(`/api/twin/render/${id}`, patchBody); toast(msg); await onDone(); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const remove = async (id: number) => {
    setBusy(true); setErr('');
    try { await del(`/api/twin/render/${id}`); toast('Hyper-render removed'); await onDone(); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const zoneRows = [
    { key: 'ed', name: 'Emergency Department', defFloor: 1 },
    { key: 'theatres', name: 'Operating Theatres', defFloor: 1 },
    ...wards.map((w: any) => ({ key: `ward_${w.id}`, name: w.name, defFloor: w.floor })),
  ];

  const updateZone = (k: string, field: keyof ZoneMap, val: number | undefined) => {
    setZones((prev) => {
      const next = { ...prev, [k]: { ...(prev[k] ?? {}) } };
      if (val === undefined || Number.isNaN(val)) delete next[k][field];
      else next[k][field] = val;
      if (!Object.keys(next[k]).length) delete next[k];
      return next;
    });
  };

  return <Modal title="Digital Twin Settings & 3D Hyper-Render Mapper" onClose={onClose} wide>
    <Tabs value={tab} onChange={setTab} tabs={[
      { id: 'upload', label: 'Upload 3D Render' },
      { id: 'calibrate', label: 'Calibration & Display' },
      { id: 'zones', label: 'Map Wards & Zones' },
      { id: 'library', label: `Render Library (${renders.length})` },
    ]} />

    {tab === 'upload' && (
      <form className="col" onSubmit={upload}>
        <div className="mute" style={{ fontSize: 12.5 }}>
          Restricted to <b>Hospital Administrators</b> and <b>Super Administrators</b>. Upload 3D meshes (<code>.obj</code>, <code>.stl</code>, embedded <code>.gltf</code>, binary <code>.glb</code>) or high-resolution campus blueprints/hyper-renders (<code>.png</code>, <code>.jpg</code>, <code>.webp</code>).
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
        </div>
        <label className="f">3D Hyper-Render File (.obj, .stl, .gltf, .glb, .png, .jpg, .webp)
          <input type="file" accept=".obj,.stl,.png,.jpg,.jpeg,.webp,.gltf,.glb" onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)} />
        </label>
        {fileStatus && <div className="row gap8"><Badge tone="ok">{fileStatus}</Badge></div>}
        {err && <div className="err" role="alert">{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Btn type="button" onClick={onClose}>Close</Btn>
          <Btn type="submit" variant="primary" busy={busy} disabled={!file}><LuUpload /> Upload & Activate</Btn>
        </div>
      </form>
    )}

    {tab === 'calibrate' && (
      <div className="col">
        {!activeMeta ? (
          <div className="mute" style={{ padding: '12px 0' }}>No active 3D hyper-render yet. Upload a 3D model or architectural render first, then align it to your hospital grid here.</div>
        ) : (
          <>
            <div className="row between wrap gap8">
              <div className="row gap8"><LuBox size={15} /> <b>{activeMeta.label}</b> <Badge tone="info">{activeMeta.kind}</Badge></div>
              <Btn size="sm" onClick={() => { setOffsetX(0); setOffsetY(0); setOffsetZ(0); setRotDeg(0); setScale(1); setOpacity(0.85); setTargetFloor(0); setMode('backdrop'); }}><LuRotateCcw /> Reset alignment</Btn>
            </div>
            <div className="grid g2">
              <label className="f">Display Mode
                <select value={mode} onChange={(e) => setMode(e.target.value as any)}>
                  <option value="backdrop">Backdrop + Live Telemetry</option>
                  <option value="overlay">Overlay on Structural Grid</option>
                  <option value="focus">Hyper-Render Focus</option>
                </select>
              </label>
              <label className="f">Target Campus Floor
                <select value={targetFloor} onChange={(e) => setTargetFloor(Number(e.target.value))}>
                  <option value={0}>Whole Campus (All Floors)</option>
                  {FLOORS.map((f) => <option key={f.n} value={f.n}>{f.label}</option>)}
                </select>
              </label>
              <label className="f">Opacity ({Math.round(opacity * 100)}%)
                <input type="range" min={0.15} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
              </label>
              <label className="f">Model Scale ({scale.toFixed(2)}x)
                <input type="range" min={0.3} max={3} step={0.05} value={scale} onChange={(e) => setScale(Number(e.target.value))} />
              </label>
              <label className="f">Yaw Rotation ({rotDeg}°)
                <input type="range" min={-180} max={180} step={5} value={rotDeg} onChange={(e) => setRotDeg(Number(e.target.value))} />
              </label>
              <label className="f">Offset X ({offsetX.toFixed(1)})
                <input type="range" min={-10} max={10} step={0.2} value={offsetX} onChange={(e) => setOffsetX(Number(e.target.value))} />
              </label>
              <label className="f">Elevation Y ({offsetY.toFixed(1)})
                <input type="range" min={-6} max={6} step={0.2} value={offsetY} onChange={(e) => setOffsetY(Number(e.target.value))} />
              </label>
              <label className="f">Depth Z ({offsetZ.toFixed(1)})
                <input type="range" min={-10} max={10} step={0.2} value={offsetZ} onChange={(e) => setOffsetZ(Number(e.target.value))} />
              </label>
            </div>
            {err && <div className="err" role="alert">{err}</div>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Btn type="button" onClick={onClose}>Close</Btn>
              <Btn type="button" variant="primary" busy={busy} onClick={saveCalibration}>Save Alignment</Btn>
            </div>
          </>
        )}
      </div>
    )}

    {tab === 'zones' && (
      <div className="col">
        <div className="row between wrap gap8">
          <div className="mute" style={{ fontSize: 12 }}>Map clinical wards, ED bays, and operating theatres onto custom floors and 3D coordinates over your active hyper-render.</div>
          <Btn size="sm" onClick={() => setZones({})}><LuRotateCcw /> Reset Zones</Btn>
        </div>
        {!activeMeta ? (
          <div className="mute" style={{ padding: '12px 0' }}>Upload and activate a 3D hyper-render first to save custom ward/zone mappings.</div>
        ) : (
          <>
            <div className="stack" style={{ maxHeight: 300, overflow: 'auto', paddingRight: 4 }}>
              {zoneRows.map((zr) => {
                const zm = zones[zr.key] ?? {};
                return (
                  <div key={zr.key} className="row wrap between gap8" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
                    <div className="row gap8" style={{ minWidth: 170 }}><LuMapPin size={14} style={{ color: 'var(--cobalt)' }} /> <b>{zr.name}</b></div>
                    <div className="row wrap gap8">
                      <label style={{ fontSize: 11.5 }}>Floor
                        <select style={{ marginLeft: 4, width: 110 }} value={zm.floor ?? zr.defFloor} onChange={(e) => updateZone(zr.key, 'floor', Number(e.target.value))}>
                          {FLOORS.map((f) => <option key={f.n} value={f.n}>Floor {f.n}</option>)}
                        </select>
                      </label>
                      <label style={{ fontSize: 11.5 }}>X
                        <input type="number" step={0.5} min={-12} max={12} style={{ marginLeft: 4, width: 64 }} placeholder="auto" value={zm.x ?? ''} onChange={(e) => updateZone(zr.key, 'x', e.target.value === '' ? undefined : Number(e.target.value))} />
                      </label>
                      <label style={{ fontSize: 11.5 }}>Z
                        <input type="number" step={0.5} min={-8} max={8} style={{ marginLeft: 4, width: 64 }} placeholder="auto" value={zm.z ?? ''} onChange={(e) => updateZone(zr.key, 'z', e.target.value === '' ? undefined : Number(e.target.value))} />
                      </label>
                      <label style={{ fontSize: 11.5 }}>Scale
                        <input type="number" step={0.1} min={0.4} max={2} style={{ marginLeft: 4, width: 64 }} placeholder="1.0" value={zm.scale ?? ''} onChange={(e) => updateZone(zr.key, 'scale', e.target.value === '' ? undefined : Number(e.target.value))} />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
            {err && <div className="err" role="alert">{err}</div>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Btn type="button" onClick={onClose}>Close</Btn>
              <Btn type="button" variant="primary" busy={busy} onClick={saveCalibration}>Save Zone Mapping</Btn>
            </div>
          </>
        )}
      </div>
    )}

    {tab === 'library' && (
      <div className="col">
        {renders.length === 0 ? (
          <div className="mute" style={{ padding: '12px 0' }}>No 3D hyper-renders uploaded yet.</div>
        ) : (
          <div className="stack" style={{ maxHeight: 280, overflow: 'auto' }}>
            {renders.map((r: any) => (
              <div key={r.id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
                <div>
                  <div className="row gap8">
                    <LuBox size={14} />
                    <b>{r.label}</b>
                    {r.id === activeMeta?.id && <Badge tone="ok">active</Badge>}
                    <Badge tone="info">{r.kind}</Badge>
                  </div>
                  <div className="mute" style={{ fontSize: 11.5 }}>{r.filename} · {(r.size_bytes / 1024).toFixed(1)} KB · {fmtDT(r.created_at)} by {r.uploaded_by}</div>
                </div>
                <div className="row gap4">
                  {r.id !== activeMeta?.id && <Btn size="sm" busy={busy} onClick={() => activate(r.id, { active: true }, 'Render activated')}>Activate</Btn>}
                  <Btn size="sm" variant="danger" busy={busy} onClick={() => remove(r.id)} aria-label={`Delete ${r.label}`}><LuTrash2 /></Btn>
                </div>
              </div>
            ))}
          </div>
        )}
        {err && <div className="err" role="alert">{err}</div>}
      </div>
    )}
  </Modal>;
}
