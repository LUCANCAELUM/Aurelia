// Aurelia build: bundles the React frontend and the Node server with esbuild (no other toolchain).
import { build, context } from 'esbuild';
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
const watch = process.argv.includes('--watch');
if (!watch) rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/web/assets', { recursive: true });
const web = { entryPoints: { app: 'web/src/main.tsx' }, bundle: true, outdir: 'dist/web/assets', format: 'iife', target: 'es2022', jsx: 'automatic', minify: !watch, sourcemap: watch, loader: { '.svg': 'dataurl' }, define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' }, logLevel: 'info' };
const srv = { entryPoints: { index: 'server/src/index.ts', app: 'server/src/app.ts' }, bundle: true, outdir: 'dist/server', platform: 'node', format: 'esm', target: 'node22', packages: 'external', sourcemap: true, logLevel: 'info' };
const copy = () => { cpSync('web/index.html', 'dist/web/index.html'); cpSync('web/favicon.svg', 'dist/web/favicon.svg'); cpSync('db/migrations', 'dist/db/migrations', { recursive: true }); };
if (watch) { for (const c of [web, srv]) await (await context(c)).watch(); copy(); console.log('watching…'); }
else { await Promise.all([build(web), build(srv)]); copy(); if (!existsSync('dist/web/assets/app.css')) throw new Error('app.css missing'); console.log('build ok'); }
