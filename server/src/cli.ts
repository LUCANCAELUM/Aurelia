import { seedDemo } from './seed.ts';
import { db } from './db.ts';
const cmd = process.argv[2];
if (cmd === 'seed') { await seedDemo(); console.log('Seed complete (no-op if users already exist).'); }
else if (cmd === 'backup') {
  const { backup } = await import('node:sqlite');
  const dest = process.argv[3] || `data/backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  await backup(db, dest); console.log('Backup written to', dest, '(copy off-host and encrypt; restore = replace DB file while server stopped)');
} else console.log('usage: cli.ts seed | backup [dest]');
