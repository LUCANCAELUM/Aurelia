import { config } from './config.ts';
import './db.ts';
import { makeServer } from './http.ts';
import './modules/auth.ts';
import './modules/patients.ts';
import './modules/ops.ts';
import './modules/insights.ts';
import './modules/clinical.ts';
import './modules/biz.ts';
import './modules/ai.ts';
import './modules/admin.ts';
import { seedDemo, DEMO_PASSWORD } from './seed.ts';
import { log } from './log.ts';

export async function start(port = config.port, host = config.host) {
  if (config.seedDemo) { await seedDemo(); }
  const server = makeServer();
  await new Promise<void>((r) => server.listen(port, host, r));
  return server;
}
const isMain = process.argv[1] && /index\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
  const s = await start();
  log('info', `AURELIA by Abuya listening on http://${config.host}:${config.port}`);
  if (config.seedDemo) console.log(`Demo mode: synthetic data loaded. Demo accounts (superadmin, hospadmin, director, doctor, nurse, pharmacist, labsci, radiologist, reception, cashier, accountant, hr, patient) share the documented demo password — never use SEED_DEMO in production. (${DEMO_PASSWORD.length} chars)`);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => s.close(() => process.exit(0)));
}
