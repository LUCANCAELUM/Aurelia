import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { get } from './api';

export interface User { id: number; username: string; name: string; role: string; roleLabel: string; department: string | null; patient_id: number | null; mfa_enabled: boolean; permissions: string[]; facility?: string; facilityName?: string; branch?: string; mflCode?: string; facilityLevel?: string }
export const AuthCtx = createContext<{ user: User; can: (p: string | string[]) => boolean; logout: () => void; go: (r: string) => void; refresh: () => void }>(null as any);
export const useAuth = () => useContext(AuthCtx);

export function useApi<T = any>(path: string | null, opts: { poll?: number } = {}) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<string | null>(null), [loading, setLoading] = useState(!!path);
  const seq = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const load = useCallback(async (silent = false) => {
    if (!path) {
      if (mounted.current) { setLoading(false); setError(null); }
      return;
    }
    const n = ++seq.current;
    if (!silent && mounted.current) setLoading(true);
    try {
      const d = await get<T>(path);
      if (mounted.current && n === seq.current) { setData(d); setError(null); }
    } catch (e: any) {
      if (mounted.current && n === seq.current) setError(e?.message || 'Failed to load');
    } finally {
      if (mounted.current && n === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { if (!opts.poll || !path) return; const t = setInterval(() => load(true), opts.poll); return () => clearInterval(t); }, [load, opts.poll, path]);
  return { data, error, loading, reload: () => load(true), setData };
}

export function useCountUp(target: number, ms = 700) {
  const safe = Number.isFinite(target) ? target : 0;
  const [v, setV] = useState(0);
  useEffect(() => {
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);
      setV(safe * e);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [safe, ms]);
  return v;
}

export function useTilt<T extends HTMLElement>(max = 4) {
  const ref = useRef<T>(null);
  const on = (e: React.PointerEvent) => { const el = ref.current; if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return; const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5; el.style.transform = `perspective(900px) rotateY(${x * max}deg) rotateX(${-y * max}deg) translateZ(0)`; };
  const off = () => { if (ref.current) ref.current.style.transform = ''; };
  return { ref, onPointerMove: on, onPointerLeave: off };
}

type T = { id: number; msg: string; tone: string };
let pushToast: (m: string, tone?: string) => void = () => {};
export const toast = (m: string, tone = 'ok') => pushToast(m, tone);
export function useToasts() {
  const [list, setList] = useState<T[]>([]);
  const timers = useRef<number[]>([]);
  useEffect(() => {
    pushToast = (msg, tone = 'ok') => {
      const id = Math.random();
      setList((l) => [...l, { id, msg, tone }]);
      const tid = window.setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 4200);
      timers.current.push(tid);
    };
    return () => { timers.current.forEach(clearTimeout); timers.current = []; };
  }, []);
  return list;
}
