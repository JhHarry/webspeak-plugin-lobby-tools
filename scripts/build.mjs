#!/usr/bin/env node
/** 构建 .wplugin（读 manifest.json + client/ + server/） */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

const files = {};
const TEXT = new Set(['.html', '.js', '.mjs', '.cjs', '.css', '.json', '.svg', '.txt', '.md']);

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (['dist', 'scripts', 'tests', 'node_modules', '.git'].includes(name)) continue;
    const full = path.join(dir, name);
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) { walk(full); continue; }
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (rel === 'manifest.json' || rel === 'README.md' || rel === 'LICENSE' ||
        rel === 'package.json' || rel === 'config.example.json') continue;
    const ext = path.extname(name).toLowerCase();
    files[rel] = TEXT.has(ext)
      ? { encoding: 'utf8', data: fs.readFileSync(full, 'utf8') }
      : { encoding: 'base64', data: fs.readFileSync(full).toString('base64') };
  }
}

for (const rel of ['client', 'server']) {
  const dir = path.join(root, rel);
  if (fs.existsSync(dir)) walk(dir);
}

for (const entry of [manifest.client?.entry, manifest.server?.entry].filter(Boolean)) {
  if (!files[entry]) { console.error('入口缺失:', entry); process.exit(1); }
}

const out = JSON.stringify({ manifest, files });
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const file = path.join(root, 'dist', `${manifest.id}-${manifest.version}.wplugin`);
fs.writeFileSync(file, out);
console.log('built:', file, `(${(Buffer.byteLength(out) / 1024).toFixed(1)} KB, ${Object.keys(files).length} files)`);
