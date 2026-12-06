import { useMemo, useRef, useState } from 'react';

const PAL = ['#22d3ee', '#8b5cf6', '#34d399', '#fbbf24', '#fb7185', '#60a5fa'];
export interface Series { name: string; data: (number | null)[]; color?: string; dash?: boolean; area?: boolean }
export function LineChart({ labels, series, height = 240, band, fmt = (n: number) => String(Math.round(n * 10) / 10), split }: { labels: string[]; series: Series[]; height?: number; band?: { lo: (number | null)[]; hi: (number | null)[]; color?: string }; fmt?: (n: number) => string; split?: number }) {
  const W = 700, H = height, P = { l: 44, r: 12, t: 12, b: 26 }, ref = useRef<HTMLDivElement>(null), [hover, setHover] = useState<number | null>(null), uid = useMemo(() => Math.random().toString(36).slice(2, 8), []);
  const vals = series.flatMap((s) => s.data.filter((v): v is number => v != null)).concat(band ? (band.lo.concat(band.hi).filter((v): v is number => v != null)) : []);
  const min = Math.min(...vals), max = Math.max(...vals), pad = (max - min) * 0.1 || 1, lo = Math.max(0, min - pad), hi = max + pad;
  const x = (i: number) => P.l + (i / Math.max(1, labels.length - 1)) * (W - P.l - P.r), y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const path = (d: (number | null)[]) => d.map((v, i) => (v == null ? '' : `${d[i - 1] == null || i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join(' ');
  const area = (d: (number | null)[]) => { const pts = d.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean) as number[][]; return pts.length ? `M${pts[0][0]},${H - P.b} ${pts.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')} L${pts[pts.length - 1][0]},${H - P.b}Z` : ''; };
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const step = Math.ceil(labels.length / 7);
  const onMove = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W; setHover(Math.max(0, Math.min(labels.length - 1, Math.round(((px - P.l) / (W - P.l - P.r)) * (labels.length - 1))))); };
  return <div ref={ref} style={{ position: 'relative' }} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="line chart">
      <defs>{series.map((s, i) => <linearGradient key={i} id={`g${uid}${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.color || PAL[i]} stopOpacity=".35" /><stop offset="1" stopColor={s.color || PAL[i]} stopOpacity="0" /></linearGradient>)}</defs>
      <g className="grid">{ticks.map((t, i) => <g key={i}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} /><text x={P.l - 6} y={y(t) + 3} textAnchor="end">{fmt(t)}</text></g>)}</g>
      {split != null && <line x1={x(split)} x2={x(split)} y1={P.t} y2={H - P.b} stroke="var(--violet)" strokeDasharray="3 4" opacity=".7" />}
      {band && <path d={`${band.hi.map((v, i) => (v == null ? '' : `${i && band.hi[i - 1] != null ? 'L' : 'M'}${x(i)},${y(v)}`)).join(' ')} ${[...band.lo].reverse().map((v, i) => { const idx = band.lo.length - 1 - i; return v == null ? '' : `L${x(idx)},${y(v)}`; }).join(' ')}Z`} fill={band.color || 'rgba(139,92,246,.18)'} />}
      {series.map((s, i) => s.area && <path key={'a' + i} d={area(s.data)} fill={`url(#g${uid}${i})`} />)}
      {series.map((s, i) => <path key={i} className="ln" d={path(s.data)} stroke={s.color || PAL[i]} strokeDasharray={s.dash ? '6 5' : undefined} style={s.dash ? { animation: 'none', strokeDashoffset: 0 } : undefined} />)}
      {labels.map((l, i) => i % step === 0 && <text key={i} x={x(i)} y={H - 7} textAnchor="middle">{l.slice(5)}</text>)}
      {hover != null && <g><line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="var(--cyan)" opacity=".5" />{series.map((s, i) => s.data[hover] != null && <circle key={i} cx={x(hover)} cy={y(s.data[hover]!)} r="4" fill={s.color || PAL[i]} stroke="#fff" strokeWidth="1.5" />)}</g>}
    </svg>
    {hover != null && <div className="tip" style={{ left: `${Math.min(75, (x(hover) / W) * 100)}%`, top: 6 }}><b>{labels[hover]}</b>{series.map((s, i) => s.data[hover] != null && <div key={i}><span style={{ color: s.color || PAL[i] }}>●</span> {s.name}: {fmt(s.data[hover]!)}</div>)}{band && band.lo[hover] != null && <div className="mute">80% band {fmt(band.lo[hover]!)}–{fmt(band.hi[hover]!)}</div>}</div>}
    <div className="legend" style={{ marginTop: 4 }}>{series.map((s, i) => <span key={i}><i style={{ background: s.color || PAL[i] }} />{s.name}</span>)}</div>
  </div>;
}
export function Bars({ data, height = 200, fmt = (n: number) => String(n), horizontal }: { data: { label: string; value: number; color?: string; sub?: string }[]; height?: number; fmt?: (n: number) => string; horizontal?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  if (horizontal) return <div className="stack">{data.map((d, i) => <div key={i}><div className="row between" style={{ fontSize: 12.5, marginBottom: 4 }}><span>{d.label}</span><span className="mute">{fmt(d.value)}{d.sub ? ` · ${d.sub}` : ''}</span></div><div className="bar"><i style={{ width: `${(d.value / max) * 100}%`, background: d.color, animationDelay: `${i * 70}ms` }} /></div></div>)}</div>;
  return <div className="row" style={{ alignItems: 'flex-end', height, gap: 10 }}>{data.map((d, i) => <div key={i} className="col grow" style={{ alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: 4 }}><span className="mute" style={{ fontSize: 11 }}>{fmt(d.value)}</span><div style={{ width: '100%', maxWidth: 46, height: `${(d.value / max) * 82}%`, minHeight: 3, borderRadius: '8px 8px 3px 3px', background: d.color || `linear-gradient(180deg,${PAL[0]},${PAL[1]})`, transformOrigin: 'bottom', animation: `growy .9s ${i * 60}ms cubic-bezier(.2,.8,.2,1) both` }} /><span style={{ fontSize: 11, color: 'var(--mute)' }}>{d.label}</span></div>)}<style>{'@keyframes growy{from{transform:scaleY(0)}}'}</style></div>;
}
export function Donut({ value, total, label, size = 120, color = '#22d3ee', sub }: { value: number; total: number; label?: string; size?: number; color?: string; sub?: string }) {
  const r = 46, c = 2 * Math.PI * r, p = total ? Math.min(1, value / total) : 0;
  return <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={`${label}: ${Math.round(p * 100)}%`}><defs><linearGradient id={`dg${label}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={color} /><stop offset="1" stopColor="#8b5cf6" /></linearGradient></defs><circle cx="60" cy="60" r={r} fill="none" stroke="var(--line)" strokeWidth="10" /><circle cx="60" cy="60" r={r} fill="none" stroke={`url(#dg${label})`} strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - p)} transform="rotate(-90 60 60)" style={{ transition: 'stroke-dashoffset 1.2s cubic-bezier(.2,.8,.2,1)' }} /><text x="60" y={sub ? 58 : 66} textAnchor="middle" style={{ fill: 'var(--text)', fontSize: 22, fontWeight: 700 }}>{Math.round(p * 100)}%</text>{sub && <text x="60" y="76" textAnchor="middle" style={{ fill: 'var(--mute)', fontSize: 10 }}>{sub}</text>}</svg>;
}
export function Spark({ data, color = '#22d3ee', w = 90, h = 26 }: { data: number[]; color?: string; w?: number; h?: number }) {
  if (data.length < 2) return null; const mn = Math.min(...data), mx = Math.max(...data), d = data.map((v, i) => `${i ? 'L' : 'M'}${(i / (data.length - 1)) * w},${h - ((v - mn) / (mx - mn || 1)) * (h - 4) - 2}`).join(' ');
  return <svg width={w} height={h}><path d={d} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" /></svg>;
}
export function Funnel({ steps }: { steps: { label: string; value: number }[] }) {
  const max = Math.max(1, ...steps.map((s) => s.value));
  return <div className="stack">{steps.map((s, i) => <div key={i} className="row"><div style={{ width: 130, fontSize: 12.5 }} className="mute">{s.label}</div><div className="bar grow" style={{ height: 22 }}><i style={{ width: `${Math.max(4, (s.value / max) * 100)}%`, animationDelay: `${i * 120}ms`, opacity: 1 - i * 0.1 }} /></div><b style={{ width: 34, textAlign: 'right' }}>{s.value}</b></div>)}</div>;
}
