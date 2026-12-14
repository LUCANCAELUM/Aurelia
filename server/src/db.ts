import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config } from './config.ts';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (config.dbPath !== ':memory:') mkdirSync(dirname(config.dbPath), { recursive: true });
export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const cache = new Map<string, any>();
const stmt = (sql: string) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
const norm = (p: any[]) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

export const all = <T = any>(sql: string, ...p: any[]): T[] => stmt(sql).all(...norm(p)) as T[];
export const get = <T = any>(sql: string, ...p: any[]): T | undefined => stmt(sql).get(...norm(p)) as T | undefined;
export const run = (sql: string, ...p: any[]) => stmt(sql).run(...norm(p)) as { changes: number | bigint; lastInsertRowid: number | bigint };
export const insert = (table: string, row: Record<string, any>): number => {
  const k = Object.keys(row);
  const r = run(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...k.map((x) => row[x]));
  return Number(r.lastInsertRowid);
};
export const update = (table: string, id: number | string, row: Record<string, any>, key = 'id') => {
  const k = Object.keys(row); if (!k.length) return;
  run(`UPDATE ${table} SET ${k.map((x) => `${x}=?`).join(',')} WHERE ${key}=?`, ...k.map((x) => row[x]), id);
};
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
// Migration runner: applies db/migrations/*.sql in filename order, once each (dev: ../../db, bundled: ../db, vercel: cwd/db).
const migDir = [
  ...['../../db/migrations', '../db/migrations'].map((r) => fileURLToPath(new URL(r, import.meta.url))),
  resolve(process.cwd(), 'db/migrations'),
].find((d) => existsSync(d));
if (!migDir) throw new Error('db/migrations directory not found');
for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) {
  const v = f.replace(/\.sql$/, '');
  if (!get('SELECT 1 FROM schema_migrations WHERE version=?', v)) {
    const sql = readFileSync(`${migDir}/${f}`, 'utf8');
    tx(() => { db.exec(sql); run('INSERT INTO schema_migrations VALUES (?,?)', v, new Date().toISOString()); });
  }
}
export const now = () => new Date().toISOString();
