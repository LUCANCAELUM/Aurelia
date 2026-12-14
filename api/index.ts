import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-ignore — built during `npm run build` prior to Vercel serverless bundling
import { ensureReady, handle } from '../dist/server/app.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  await ensureReady();
  return handle(req, res);
}
