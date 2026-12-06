process.env.DB_PATH = ':memory:'; process.env.SCRYPT_N = '1024'; process.env.LOG_LEVEL ??= 'silent'; process.env.TRUST_PROXY = 'true'; process.env.SEED_DEMO = 'true'; process.env.NODE_ENV = 'test';
const { start } = await import('../src/index.ts');
export const server = await start(0);
export const base = `http://127.0.0.1:${(server.address() as any).port}`;
export const PW = 'Aurelia!Demo2026';
let ipN = 10;
export interface Client { cookie: string; csrf: string; call: (m: string, p: string, body?: any, h?: Record<string, string>) => Promise<{ status: number; body: any; headers: Headers }> }
export function anon(ip = `10.9.${ipN++}.1`): Client {
  const c: Client = { cookie: '', csrf: '', call: async (m, p, body, h = {}) => {
    const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(c.cookie ? { cookie: c.cookie } : {}), ...(c.csrf && m !== 'GET' ? { 'x-csrf-token': c.csrf } : {}), ...h }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let b: any; try { b = JSON.parse(t); } catch { b = t; } return { status: r.status, body: b, headers: r.headers };
  } }; return c;
}
export async function login(username: string, password = PW): Promise<Client> {
  const c = anon(); const r = await c.call('POST', '/api/auth/login', { username, password });
  if (r.status !== 200) throw new Error(`login ${username} -> ${r.status}`);
  c.cookie = (r.headers.get('set-cookie') || '').split(';')[0]; c.csrf = r.body.csrf; return c;
}
export const db = await import('../src/db.ts');
