export class ApiError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
let csrf = '';
let sessionToken = '';
try {
  csrf = sessionStorage.getItem('au_csrf') || '';
  sessionToken = sessionStorage.getItem('au_st') || '';
} catch {}
export const setCsrf = (t: string) => {
  csrf = t || '';
  try { if (csrf) sessionStorage.setItem('au_csrf', csrf); else sessionStorage.removeItem('au_csrf'); } catch {}
};
export const setAuth = (csrfToken: string, tok?: string) => {
  setCsrf(csrfToken);
  if (tok !== undefined) {
    sessionToken = tok || '';
    try { if (sessionToken) sessionStorage.setItem('au_st', sessionToken); else sessionStorage.removeItem('au_st'); } catch {}
  }
};
export const clearAuth = () => setAuth('', '');

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      ...(sessionToken ? { authorization: `Bearer ${sessionToken}` } : {}),
      ...(csrf && method !== 'GET' ? { 'x-csrf-token': csrf } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith('/api/auth/login') && path !== '/api/auth/me') {
      clearAuth();
      window.dispatchEvent(new Event('au-unauth'));
    }
    throw new ApiError(r.status, j.error || 'error', j.message || j.error || `Request failed (${r.status})`);
  }
  return j as T;
}
export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const patch = <T = any>(p: string, b?: unknown) => api<T>('PATCH', p, b ?? {});
export const put = <T = any>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});
export const del = <T = any>(p: string) => api<T>('DELETE', p);
export const errMsg = (e: any) => (e instanceof ApiError ? e.message : 'Something went wrong');
export const ago = (iso?: string | null) => { if (!iso) return '—'; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`; if (m < 1440) return `${Math.round(m / 60)} h ago`; return `${Math.round(m / 1440)} d ago`; };
export const fmtDT = (iso?: string | null) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtD = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
export const money = (n: number) => (n ?? 0).toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const money2 = (n: number) => (n ?? 0).toLocaleString(undefined, { style: 'currency', currency: 'USD' });
