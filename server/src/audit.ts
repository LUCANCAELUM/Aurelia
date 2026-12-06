import { createHash } from 'node:crypto';
import { all, get, run, now } from './db.ts';

export interface Actor { id?: number | null; username?: string | null; role?: string | null; ip?: string | null }

const digest = (prev: string, r: any) =>
  createHash('sha256').update(prev + '|' + [r.ts, r.user_id ?? '', r.username ?? '', r.role ?? '', r.action, r.entity ?? '', r.entity_id ?? '', r.outcome, r.ip ?? '', r.detail ?? ''].join('|')).digest('hex');

/** Append-only, hash-chained audit trail. `detail` must contain codes/ids only — never PHI. */
export function audit(a: Actor, action: string, entity?: string | null, entityId?: string | number | null, outcome: 'ok' | 'denied' | 'fail' = 'ok', detail?: string) {
  const prev = get<{ hash: string }>('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1')?.hash ?? 'GENESIS';
  const row = { ts: now(), user_id: a.id ?? null, username: a.username ?? null, role: a.role ?? null, action, entity: entity ?? null, entity_id: entityId == null ? null : String(entityId), outcome, ip: a.ip ?? null, detail: detail ?? null };
  run('INSERT INTO audit_log (ts,user_id,username,role,action,entity,entity_id,outcome,ip,detail,prev_hash,hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    row.ts, row.user_id, row.username, row.role, row.action, row.entity, row.entity_id, row.outcome, row.ip, row.detail, prev, digest(prev, row));
}

export function verifyChain(): { ok: boolean; checked: number; brokenAt?: number } {
  let prev = 'GENESIS', n = 0;
  for (const r of all('SELECT * FROM audit_log ORDER BY seq ASC')) {
    if (r.prev_hash !== prev || r.hash !== digest(prev, r)) return { ok: false, checked: n, brokenAt: r.seq };
    prev = r.hash; n++;
  }
  return { ok: true, checked: n };
}
