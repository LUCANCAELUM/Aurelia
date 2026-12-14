import { ensureReady, handle } from '../dist/server/app.js';

export default async function handler(req, res) {
  if (req.url) {
    try {
      const u = new URL(req.url, 'http://localhost');
      const auPath = u.searchParams.get('__au_path');
      if (auPath !== null) {
        u.searchParams.delete('__au_path');
        const clean = auPath.replace(/^\/+/, '');
        u.pathname = clean ? `/api/${clean}` : '/api/';
      } else if (u.pathname === '/api/index' || u.pathname === '/api/index.mjs') {
        const orig = String(req.headers['x-invoke-path'] || req.headers['x-matched-path'] || '');
        if (orig.startsWith('/api/')) u.pathname = orig;
      }
      req.url = u.pathname + u.search;
    } catch {}
  }
  if (req.url !== '/api/ping') await ensureReady();
  return handle(req, res);
}
