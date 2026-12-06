// Structured JSON logging. Callers pass codes and identifiers only — never clinical content or request bodies.
const SAFE = new Set(['ts', 'level', 'msg', 'reqId', 'method', 'path', 'status', 'ms', 'user', 'code', 'err', 'errmsg']);
export function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  if (process.env.LOG_LEVEL === 'silent') return;
  const out: Record<string, unknown> = { ts: new Date().toISOString(), level, msg };
  for (const [k, v] of Object.entries(fields)) if (SAFE.has(k)) out[k] = v;
  (level === 'error' ? console.error : console.log)(JSON.stringify(out));
}
