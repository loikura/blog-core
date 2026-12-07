import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const siblingDirectory = resolve(process.argv[2] || '..');
const modules = [
  "yorunote-web-interactions",
  "yorunote-illustration-motion",
  "yorunote-screening-room",
  "yorunote-anime-studio",
  "yorunote-anime-rankings",
  "yorunote-airing-timeline",
  "yorunote-pixel-street"
];
const missing = modules.filter(name => !existsSync(resolve(siblingDirectory, name, 'README.md')));
if (missing.length) throw new Error('缺少同级模块：' + missing.join('、'));
for (const module of modules) {
  for (const part of ['public', 'server', 'drizzle']) {
    const source = resolve(siblingDirectory, module, part);
    if (existsSync(source)) cpSync(source, resolve(part), { recursive: true });
  }
}
