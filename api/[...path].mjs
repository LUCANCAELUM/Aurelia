import { ensureReady, handle } from '../dist/server/app.js';

export default async function handler(req, res) {
  if (req.url) {
    try {
      const u = new URL(req.url, 'http://localhost');
      u.searchParams.delete('...path');
      req.url = u.pathname + u.search;
    } catch {}
  }
  if (req.url !== '/api/ping') await ensureReady();
  return handle(req, res);
}
