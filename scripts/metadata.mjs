#!/usr/bin/env node
/**
 * 生成 plugin.json：node scripts/metadata.mjs <FULL_PACKAGE_COMMIT_SHA>
 * - 读取 dist 中的包并计算 SHA-256
 * - 校验给定提交存在，且该提交中的包与当前构建包逐字节一致
 * - 输出 plugin.json（ref 为 40 位提交 SHA）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const ref = process.argv[2];
if (!ref || !/^[a-f0-9]{40}$/.test(ref)) {
  console.error('用法: node scripts/metadata.mjs <40位提交SHA>');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const rel = `dist/${manifest.id}-${manifest.version}.wplugin`;
const abs = path.join(root, rel);
if (!fs.existsSync(abs)) {
  console.error('缺少构建产物:', rel, '（先运行 npm run build）');
  process.exit(1);
}

const bytes = fs.readFileSync(abs);
const sha = crypto.createHash('sha256').update(bytes).digest('hex');

// 校验提交存在且其中包含该包（内容一致）
let committed;
try {
  committed = execFileSync('git', ['show', `${ref}:${rel}`], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
} catch {
  console.error(`提交 ${ref} 中没有 ${rel}，请先提交源码与构建包`);
  process.exit(1);
}
const committedSha = crypto.createHash('sha256').update(committed).digest('hex');
if (committedSha !== sha) {
  console.error('提交中的包与当前构建包不一致');
  console.error('  提交中:', committedSha);
  console.error('  当前  :', sha);
  process.exit(1);
}

const metadata = { manifest, package: { ref, path: rel, sha256: sha } };
fs.writeFileSync(path.join(root, 'plugin.json'), JSON.stringify(metadata, null, 2) + '\n');

console.log('plugin.json 已生成');
console.log('  ref   :', ref);
console.log('  path  :', rel);
console.log('  sha256:', sha);
