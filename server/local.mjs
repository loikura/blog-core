import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname, extname, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import http, { createServer, IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { createApp } from './app.mjs';

// Apply proxy settings loaded from the local environment file before catalog requests.
if (process.env.NODE_USE_ENV_PROXY === '1') http.setGlobalProxyFromEnv?.();

const root = resolve(import.meta.dirname, '..');
const dbFile = resolve(process.env.DB_FILE || resolve(root, 'data', 'yorunote.sqlite'));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
mkdirSync(dirname(dbFile), { recursive: true });
const sqlite = new DatabaseSync(dbFile);
sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
sqlite.exec('CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY);');
for (const file of readdirSync(resolve(root, 'drizzle')).filter(name => name.endsWith('.sql')).sort()) {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    if (!sqlite.prepare('SELECT 1 FROM local_migrations WHERE name = ?').get(file)) {
      sqlite.exec(readFileSync(resolve(root, 'drizzle', file), 'utf8'));
      sqlite.prepare('INSERT INTO local_migrations (name) VALUES (?)').run(file);
    }
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

const db = {
  transaction(action) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
  prepare(sql) {
    const stmt = sqlite.prepare(sql);
    function bind(...params) {
      return {
        all: () => ({ results: stmt.all(...params) }),
        first: () => stmt.get(...params),
        run: () => ({ meta: stmt.run(...params) })
      };
    }
    return { ...bind(), bind };
  }
};

const media = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.ttf': 'font/ttf', '.png': 'image/png', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const publicDir = resolve(root, 'public');
const app = createApp(path => {
  const mime = media[extname(path)];
  const localTransition = /^\/media\/(section-draw\.mp4)$/.exec(path);
  const file = localTransition ? resolve(root, 'data', 'local-media', localTransition[1]) : resolve(publicDir, '.' + path);
  if (!mime || (!localTransition && !file.startsWith(publicDir + sep))) return null;
  try {
    return { mime, bytes: readFileSync(file) };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
});

const server = createServer({ IncomingMessage }, async (req, res) => {
  try {
    const options = { method: req.method, headers: req.headers };
    if (!['GET', 'HEAD'].includes(req.method)) {
      options.body = Readable.toWeb(req);
      options.duplex = 'half';
    }
    const url = new URL(req.url, 'http://localhost');
    const response = await app.fetch(new Request(url, options), { DB: db, ADMIN_KEY: process.env.ADMIN_KEY });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res);
    else res.end();
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('服务器处理失败。');
  }
});
server.listen(port, host, () => console.log(`オタクのひみつきち  http://${host}:${server.address().port}`));
