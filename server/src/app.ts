import './db.ts';
import { handle, makeServer, setReadyHook } from './http.ts';
import './modules/auth.ts';
import './modules/patients.ts';
import './modules/ops.ts';
import './modules/insights.ts';
import './modules/clinical.ts';
import './modules/biz.ts';
import './modules/ai.ts';
import './modules/admin.ts';
import { config } from './config.ts';
import { seedDemo } from './seed.ts';

let readyPromise: Promise<void> | null = null;

export function ensureReady(): Promise<void> {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (config.seedDemo) await seedDemo();
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

setReadyHook(ensureReady);

export { handle, makeServer };
