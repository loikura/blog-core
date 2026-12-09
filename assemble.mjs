import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const target = dirname(fileURLToPath(import.meta.url));
const siblingDirectory = process.argv[2] ? resolve(process.argv[2]) : dirname(target);
const modules = [
  ['SiteDock', 'web-interactions'],
  ['LayerMotion', 'illustration-motion'],
  ['StoryReel', 'screening-room'],
  ['AnimeKit', 'anime-toolkit'],
  ['AnimeSchedule', 'airing-timeline'],
  ['PixelStreet', 'pixel-street']
];
const roots = modules.map(names => names.find(name => existsSync(resolve(siblingDirectory, name, 'README.md'))));
const missing = modules.filter((_, i) => !roots[i]).map(names => names[0]);
if (missing.length) throw new Error('缺少同级模块：' + missing.join('、'));
function copyTree(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = resolve(source, entry.name);
    const to = resolve(destination, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else copyFileSync(from, to);
  }
}
for (const module of roots) {
  for (const part of ['public', 'server', 'drizzle']) {
    const source = resolve(siblingDirectory, module, part);
    if (existsSync(source)) copyTree(source, resolve(target, part));
  }
}
