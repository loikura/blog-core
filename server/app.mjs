import { studioRequest } from './studio.mjs';
import { animeRankings, rankingImage } from './ratings.mjs';
import { airingTimeline, animeEpisodeTimeline, searchAiringTitles } from './timeline.mjs';
import { safeLink } from '../public/body-links.js';
import { layoutItems, parsePictureLayout } from '../public/image-layout.js';

const maxImageSize = 1_400_000;
const maxFormSize = maxImageSize + 32_000;
const categories = ['动漫杂谈', '图片分享', '游戏分享', '音乐分享'];
const entryId = /^\/api\/entries\/([\da-f-]{36})$/;
const postPage = /^\/posts\/([\da-f-]{36})\/?$/;
const profileColumns = 'tagline, about, owner, interests, contact, banner_revision';
const metadata = `id, title, work, category, note, created_at, image_revision`;
const entryDetails = metadata + ', body_blocks, body_cover_id, cover_layout, layout_revision';
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'sha256-SZZAtU9FEjEKltLs+UHcTsJIYO3CYqwaRXrBM/LV784='; img-src 'self' blob:; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'"
};
const encoder = new TextEncoder();

const maxAudioSize = 30_000_000;
const draftLifetime = 48 * 60 * 60 * 1000;
const draftPath = /^\/api\/image-drafts\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const mediaId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const imagePath = /^\/api\/entries\/([\da-f-]{36})\/body\/([\da-f-]{36})$/;
const audioPath = /^\/api\/entries\/([\da-f-]{36})\/audio\/([\da-f-]{36})$/;

function readPictureLayout(value) {
  if (value === undefined) return undefined;
  const layout = parsePictureLayout(value);
  if (!layout) fail('图片尺寸或位置无效。');
  return layout;
}

function readBlocks(form, legacyNote) {
  const source = form.get('blocks');
  if (source === null) return { note: legacyNote };
  if (typeof source !== 'string') fail('正文格式无效。');
  let blocks;
  try {
    blocks = JSON.parse(source);
  } catch {
    fail('正文格式无效。');
  }
  if (!Array.isArray(blocks)) fail('正文格式无效。');
  const seen = new Set();
  for (const block of blocks) {
    if (!block || typeof block !== 'object') fail('正文格式无效。');
    if (typeof block.text === 'string') continue;
    if (typeof block.id !== 'string' || !mediaId.test(block.id) || seen.has(block.id)) fail('正文图片格式无效。');
    seen.add(block.id);
  }
  const typedBlocks = blocks.map(block => {
    if (typeof block.text !== 'string') {
      const layout = readPictureLayout(block.layout);
      return layout ? { id: block.id, layout } : { id: block.id };
    }
    if (block.links === undefined) return { text: block.text };
    if (!Array.isArray(block.links) || block.links.length > block.text.length) fail('正文链接格式无效。');
    let previousEnd = 0;
    const links = block.links.map(link => {
      if (!link || typeof link !== 'object') fail('正文链接格式无效。');
      const { start, end } = link;
      const href = safeLink(link.href);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < previousEnd ||
          end <= start || end > block.text.length || /[\r\n]/.test(block.text.slice(start, end)) || !href) {
        fail('正文链接格式无效。');
      }
      previousEnd = end;
      return { start, end, href };
    });
    return links.length ? { text: block.text, links } : { text: block.text };
  });
  return { blocks: typedBlocks, note: typedBlocks.map(block => block.text ?? '').join('\n').trim() };
}

async function readInlineImages(form, blocks, readImageFile) {
  const images = new Map();
  for (const block of blocks ?? []) {
    const file = block.id && form.get('inline-' + block.id);
    if (file) {
      const image = await readImageFile(file);
      if (!image) fail('正文中有一张图片无法读取。');
      images.set(block.id, image);
    }
  }
  return images;
}

function identifyAudio(bytes) {
  const label = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  const frame = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0 &&
    (bytes[2] & 0xf0) !== 0xf0 && (bytes[2] & 0x0c) !== 0x0c;
  if (label(0, 3) === 'ID3' || frame) return 'audio/mpeg';
  if (label(0, 4) === 'RIFF' && label(8, 4) === 'WAVE') return 'audio/wav';
  if (label(0, 4) === 'fLaC') return 'audio/flac';
  if (label(0, 4) === 'OggS' && /OpusHead|vorbis/.test(label(24, 100))) return 'audio/ogg';
  if (label(4, 4) === 'ftyp' && /^(?:M4[ABP] |isom|iso[256]|mp4[12])$/.test(label(8, 4))) return 'audio/mp4';
}

async function readAudio(file) {
  if (!(file instanceof File) || !file.size) return null;
  if (file.size > maxAudioSize) fail('音频不能超过 30 MB。', 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = identifyAudio(bytes);
  if (!mime) fail('请选择 MP3、M4A、WAV、OGG、Opus 或 FLAC 音频。', 415);
  return { bytes, mime, name: file.name.slice(0, 180) || '音频', revision: crypto.randomUUID() };
}

function track(db, id) {
  return db.prepare('SELECT name, mime, revision FROM entry_audio WHERE entry_id = ?').bind(id).first();
}

function storedBlocks(row) {
  return row.body_blocks ? JSON.parse(row.body_blocks) : [{ text: row.note }];
}

function describeEntry(db, row) {
  const trackInfo = track(db, row.id);
  return {
    ...entry(row),
    bodyCoverId: row.body_cover_id,
    coverLayout: row.cover_layout ? JSON.parse(row.cover_layout) : null,
    layoutVersion: row.layout_revision,
    blocks: storedBlocks(row).map(block =>
      block.id ? { ...block, image: '/api/entries/' + row.id + '/body/' + block.id } : block),
    audio: trackInfo ? {
      name: trackInfo.name, mime: trackInfo.mime, url: '/api/entries/' + row.id + '/audio/' + trackInfo.revision
    } : null
  };
}

function serveAudio(request, db, id, revision) {
  const audio = db.prepare('SELECT mime, length(bytes) AS size FROM entry_audio WHERE entry_id = ? AND revision = ?')
    .bind(id, revision).first();
  if (!audio) return json({ error: '音频不存在。' }, 404);
  const { mime, size } = audio;
  const responseHeaders = {
    ...headers, 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store'
  };
  let start = 0;
  let end = size - 1;
  const range = request.headers.get('Range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(Number(match[2]), end);
    } else if (match?.[2] && Number(match[2]) > 0) {
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = size;
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...responseHeaders, 'Content-Range': 'bytes */' + size } });
    }
    responseHeaders['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  }
  const length = end - start + 1;
  responseHeaders['Content-Length'] = length;
  const method = request.method;
  const data = method === 'HEAD' ? null : db.prepare('SELECT substr(bytes, ?, ?) AS part FROM entry_audio WHERE entry_id = ? AND revision = ?')
    .bind(start + 1, length, id, revision).first().part;
  return new Response(data, { status: range ? 206 : 200, headers: responseHeaders });
}

function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { ...headers, 'Cache-Control': 'no-store', ...extra } });
}

function entry(row) {
  return {
    id: row.id, title: row.title, work: row.work, category: row.category,
    note: row.note, createdAt: row.created_at,
    image: `/api/images/${row.id}/${row.image_revision}`
  };
}

async function matchesKey(request, expected) {
  const provided = request.headers.get('X-Yorunote-Key') ?? '';
  if (expected.length < 32 || provided.length > 256) return false;
  const hashes = await Promise.all([provided, expected].map(value => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  const given = new Uint8Array(hashes[0]);
  const saved = new Uint8Array(hashes[1]);
  let difference = 0;
  for (let i = 0; i < saved.length; i++) difference |= given[i] ^ saved[i];
  return difference === 0;
}

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

async function readForm(request, limit = maxFormSize) {
  const type = request.headers.get('Content-Type');
  if (!type?.startsWith('multipart/form-data;') || !request.body) fail('请提交图文表单。', 415);
  if (Number(request.headers.get('Content-Length')) > limit) fail('上传内容过大，请缩小图片或音频后重试。', 413);
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      fail('上传内容过大，请缩小图片或音频后重试。', 413);
    }
    parts.push(value);
  }
  try {
    return await new Response(new Blob(parts), { headers: { 'Content-Type': type } }).formData();
  } catch {
    fail('表单无法读取，请重新选择图片。');
  }
}

function toBase64(bytes) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(''));
}

function fromBase64(value) {
  const bytes = atob(value);
  return Uint8Array.from(bytes, character => character.charCodeAt(0));
}

function imageType(bytes) {
  const starts = signature => signature.every((byte, index) => bytes[index] === byte);
  if (starts([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  if (starts([255, 216, 255])) return 'image/jpeg';
  if (starts([82, 73, 70, 70]) && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
}

async function readEntry(request) {
  const form = await readForm(request, maxAudioSize + maxFormSize + 2_000_000);
  const string = name => typeof form.get(name) === 'string' ? form.get(name).trim() : '';
  const title = string('title');
  const work = string('work');
  const category = string('category');
  const { blocks, note } = readBlocks(form, string('note'));
  if (!title || title.length > 80 || work.length > 100 || note.length > 4000 || !categories.includes(category)) {
    fail('请检查标题、分类和正文的字数，正文最多 4000 字。');
  }
  const cover = await readImage(form.get('image'));
  const soundtrack = await readAudio(form.get('audio'));
  if (soundtrack && category !== '音乐分享') fail('音频只能添加到音乐分享。');
  const images = await readInlineImages(form, blocks, readImageFile);
  return { title, work, note, category, cover, blocks, images, soundtrack, layoutVersion: form.get('layoutVersion'), removeAudio: form.get('removeAudio') === '1' };
}

async function readImageFile(image) {
  if (!(image instanceof File) || !image.size) return null;
  if (image.size > maxImageSize) fail('图片过大，请换一张图片。', 413);
  const bytes = new Uint8Array(await image.arrayBuffer());
  const mime = imageType(bytes);
  if (!mime) fail('图片需要为 JPEG、PNG 或 WebP 格式。', 415);
  return { bytes, mime };
}

async function readImage(image) {
  const file = await readImageFile(image);
  if (file) return { image: toBase64(file.bytes), mime: file.mime, revision: crypto.randomUUID() };
}


function imageResponse(row, method) {
  if (!row) return json({ error: '图片不存在。' }, 404);
  return new Response(method === 'HEAD' ? null : fromBase64(row.image), {
    headers: { ...headers, 'Content-Type': row.mime, 'Cache-Control': 'private, no-store' }
  });
}

function profile(row) {
  const { tagline, about, owner, interests, contact } = row;
  return {
    tagline, about, owner, interests, contact,
    banner: row.banner_revision ? '/api/site/banner/' + row.banner_revision : '/media/neon.webp'
  };
}

async function updateProfile(request, db) {
  const form = await readForm(request);
  const maxima = { tagline: 140, about: 3600, owner: 140, interests: 900, contact: 500 };
  const values = Object.entries(maxima).map(([name, max]) => {
    const value = form.get(name);
    if (typeof value !== 'string' || value.trim().length > max) fail('请检查小站资料的字数。');
    return value.trim();
  });
  const upload = await readImage(form.get('banner'));
  const replace = Boolean(upload || form.get('resetBanner') === 'on');
  const row = await db.prepare(`UPDATE site_profile SET tagline = ?, about = ?, owner = ?, interests = ?, contact = ?,
    banner = CASE WHEN ? THEN ? ELSE banner END,
    banner_mime = CASE WHEN ? THEN ? ELSE banner_mime END,
    banner_revision = CASE WHEN ? THEN ? ELSE banner_revision END
    WHERE id = 1 RETURNING ${profileColumns}`)
    .bind(...values, Number(replace), upload?.image ?? null, Number(replace), upload?.mime ?? null,
      Number(replace), upload?.revision ?? null).first();
  return json(profile(row));
}

function saveEntry(db, item, id) {
  const create = !id;
  id ??= crypto.randomUUID();
  const current = !create && db.prepare('SELECT body_blocks, body_cover_id, layout_revision FROM entries WHERE id = ?').bind(id).first();
  if (!create && !current) fail('这篇碎碎念已不存在。', 404);
  if (current && item.layoutVersion !== null && (item.layoutVersion || null) !== current.layout_revision) {
    fail('文章已有新的改动，请刷新后重新编辑。', 409);
  }

  const existingImages = db.prepare('SELECT id FROM entry_body_images WHERE entry_id = ?').bind(id).all().results;
  const known = new Set(existingImages.map(image => image.id));
  let blocks = item.blocks;
  if (!blocks && current?.body_blocks) {
    // Preserving attachments also supports older clients that still submit a plain note.
    blocks = [{ text: item.note }, ...JSON.parse(current.body_blocks).filter(block => block.id)];
  }
  const inlineIds = new Set(blocks?.flatMap(block => block.id ? [block.id] : []) ?? []);
  const now = Date.now();
  const staged = new Set();
  const pending = db.prepare('SELECT id FROM entry_image_drafts WHERE id = ? AND created_at >= ?');
  for (const imageId of inlineIds) {
    if (known.has(imageId) || item.images.has(imageId)) continue;
    if (!pending.bind(imageId, now - draftLifetime).first()) fail('正文图片未上传或已过期，请重试保存。', 409);
    staged.add(imageId);
  }

  const keepAudio = item.category === '音乐分享' && !item.removeAudio;
  const audio = item.soundtrack || (keepAudio && track(db, id));
  if (!item.note && !inlineIds.size && !audio) fail('请填写正文，或添加正文图片、音乐。');
  let cover = item.cover;
  let bodyCover = cover ? null : current?.body_cover_id ?? null;
  const firstImage = inlineIds.values().next().value;
  if (!cover && (create || bodyCover) && firstImage && firstImage !== bodyCover) {
    let source = item.images.get(firstImage);
    if (!source) {
      source = staged.has(firstImage)
        ? db.prepare('SELECT bytes, mime FROM entry_image_drafts WHERE id = ?').bind(firstImage).first()
        : db.prepare('SELECT bytes, mime FROM entry_body_images WHERE entry_id = ? AND id = ?').bind(id, firstImage).first();
    }
    cover = { image: toBase64(source.bytes), mime: source.mime, revision: crypto.randomUUID() };
    bodyCover = firstImage;
  }
  if (!firstImage) bodyCover = null;
  const values = [item.title, item.work, item.category, item.note, blocks ? JSON.stringify(blocks) : null, bodyCover];
  if (create) {
    if (!cover) fail('请选择主图，或在正文中插入一张图片。');
    db.prepare(`INSERT INTO entries (id, title, work, category, note, body_blocks, body_cover_id, image, mime, image_revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, ...values, cover.image, cover.mime, cover.revision, new Date().toISOString()).run();
  } else {
    db.prepare(`UPDATE entries SET title = ?, work = ?, category = ?, note = ?, body_blocks = ?, body_cover_id = ?,
      image = COALESCE(?, image), mime = COALESCE(?, mime), image_revision = COALESCE(?, image_revision), layout_revision = ? WHERE id = ?`)
      .bind(...values, cover?.image ?? null, cover?.mime ?? null, cover?.revision ?? null, crypto.randomUUID(), id).run();
  }

  for (const image of existingImages) {
    if (!inlineIds.has(image.id)) db.prepare('DELETE FROM entry_body_images WHERE entry_id = ? AND id = ?').bind(id, image.id).run();
  }
  for (const [imageId, image] of item.images) {
    db.prepare(`INSERT INTO entry_body_images (id, entry_id, bytes, mime) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET bytes = excluded.bytes, mime = excluded.mime WHERE entry_body_images.entry_id = excluded.entry_id`)
      .bind(imageId, id, image.bytes, image.mime).run();
    if (!db.prepare('SELECT id FROM entry_body_images WHERE id = ? AND entry_id = ?').bind(imageId, id).first()) {
      fail('正文图片编号已被使用，请重新添加。', 409);
    }
  }
  for (const imageId of staged) {
    const added = db.prepare(`INSERT OR IGNORE INTO entry_body_images (id, entry_id, bytes, mime)
      SELECT id, ?, bytes, mime FROM entry_image_drafts WHERE id = ?`).bind(id, imageId).run();
    if (!added.meta.changes) fail('正文图片编号已被使用，请重新添加。', 409);
    db.prepare('DELETE FROM entry_image_drafts WHERE id = ?').bind(imageId).run();
  }
  if (item.soundtrack) {
    const { revision, bytes, mime, name } = item.soundtrack;
    db.prepare(`INSERT INTO entry_audio (entry_id, revision, bytes, mime, name) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(entry_id) DO UPDATE SET revision = excluded.revision, bytes = excluded.bytes, mime = excluded.mime, name = excluded.name`)
      .bind(id, revision, bytes, mime, name).run();
  } else if (!keepAudio) {
    db.prepare('DELETE FROM entry_audio WHERE entry_id = ?').bind(id).run();
  }
  const row = db.prepare(`SELECT ${entryDetails} FROM entries WHERE id = ?`).bind(id).first();
  return describeEntry(db, row);
}

function saveImageLayout(db, id, version, positions) {
  const row = db.prepare('SELECT ' + entryDetails + ' FROM entries WHERE id = ?').bind(id).first();
  if (!row) fail('这篇碎碎念已不存在。', 404);
  if (version !== row.layout_revision) fail('文章已有新的改动，请刷新后重新调整图片。', 409);
  const cover = row.body_cover_id ? null : (row.cover_layout ? JSON.parse(row.cover_layout) : {});
  const original = layoutItems(storedBlocks(row), cover);
  if (!Array.isArray(positions) || positions.length !== original.length) fail('图片排版格式无效。');
  const used = new Set();
  const blocks = [];
  let previousText = -1;
  let coverLayout = null;
  for (const position of positions) {
    const index = position?.index;
    if (!Number.isInteger(index) || index < 0 || index >= original.length || used.has(index)) fail('图片排版格式无效。');
    used.add(index);
    const block = original[index];
    if (!block.id) {
      if (index < previousText) fail('段落顺序已改变，请重新调整。');
      previousText = index;
      blocks.push(block);
      continue;
    }
    const layout = readPictureLayout(position.layout);
    if (block.id === 'cover') {
      if (layout || blocks.length) coverLayout = { index: blocks.length, layout: layout ?? { width: 100, align: 'center' } };
    }
    else blocks.push(layout ? { id: block.id, layout } : { id: block.id });
  }
  const revision = crypto.randomUUID();
  db.prepare('UPDATE entries SET body_blocks = ?, cover_layout = ?, layout_revision = ? WHERE id = ?')
    .bind(JSON.stringify(blocks), coverLayout ? JSON.stringify(coverLayout) : null, revision, id).run();
  return describeEntry(db, {
    ...row, body_blocks: JSON.stringify(blocks),
    cover_layout: coverLayout ? JSON.stringify(coverLayout) : null, layout_revision: revision
  });
}

function createApp(assets) {
  const sessions = new Map();

    const openSession = request => {
      const cookie = request.headers.get('Cookie') || '';
      const token = cookie.match(/(?:^|;\s*)yorunote_session=([0-9a-f-]{36})(?:;|$)/)?.[1];
      if (!token) return null;
      const expires = sessions.get(token);
      if (!expires || expires <= Date.now()) {
        sessions.delete(token);
        return null;
      }
      return token;
    };

    const sessionCookie = (request, token = '', seconds = 0) => {
      const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
      return 'yorunote_session=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + seconds + secure;
    };

  return {
    async fetch(request, env) {
      const { pathname, searchParams } = new URL(request.url);
      const method = request.method;
      if (!pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') return json({ error: '请求方法无效。' }, 405);
        const page = { '/': '/index.html', '/collection': '/collection.html', '/collection/': '/collection.html', '/about': '/about.html', '/about/': '/about.html', '/screening': '/screening.html', '/screening/': '/screening.html', '/studio': '/studio.html', '/studio/': '/studio.html', '/ratings': '/ratings.html', '/ratings/': '/ratings.html', '/timeline': '/timeline.html', '/timeline/': '/timeline.html' };
        const staticPath = postPage.test(pathname) ? '/post.html' : Object.hasOwn(page, pathname) ? page[pathname] : pathname;
        const asset = await assets(staticPath);
        if (!asset) return json({ error: '页面不存在。' }, 404);
        return new Response(method === 'HEAD' ? null : asset.bytes, { headers: {
          ...headers, 'Content-Type': asset.mime, 'Content-Length': asset.bytes.byteLength,
          'Cache-Control': pathname.startsWith('/media/') ? 'public, max-age=86400' : 'no-cache'
        } });
      }
      try {
        const db = env.DB;
        if (!db) return json({ error: '数据库暂不可用。' }, 503);
        if (pathname === '/api/health' && method === 'GET') {
          await db.prepare('SELECT COUNT(*) AS total FROM entries').first();
          return json({ status: 'ok' });
        }
        if (pathname === '/api/airing-timeline' && method === 'GET') return json(await airingTimeline(db));
        if (pathname === '/api/airing-timeline/search' && method === 'GET') {
          const keyword = searchParams.get('q')?.trim();
          if (!keyword || keyword.length > 100) fail('请输入 1 到 100 个字符的番名。');
          const results = await searchAiringTitles(keyword).catch(() => fail('暂时无法搜索 AniList，请稍后重试。', 503));
          return json({ results });
        }
        if (pathname === '/api/airing-timeline/episodes' && method === 'GET') {
          const id = Number(searchParams.get('id'));
          const page = Number(searchParams.get('page') ?? '1');
          if (!Number.isInteger(id) || id < 1 || id > 2147483647 || !Number.isInteger(page) || page < 1 || page > 2147483647) {
            fail('番剧编号或页码无效。');
          }
          const result = await animeEpisodeTimeline(id, page).catch(() => fail('暂时无法读取单集排期，请稍后重试。', 503));
          if (!result) fail('没有找到这部番剧。', 404);
          return json(result);
        }
        if (pathname === '/api/anime-rankings' && method === 'GET') {
          const ranking = await animeRankings(searchParams.get('period') ?? 'year', searchParams.get('refresh') === '1',
            searchParams.get('source') ?? 'anilist', db);
          return ranking ? json(ranking) : json({ error: '排行榜类型无效。' }, 400);
        }
        if (pathname.startsWith('/api/anime-rankings/image/') && method === 'GET') {
          const image = await rankingImage(pathname.slice('/api/anime-rankings/image/'.length), headers);
          return image ?? json({ error: '图像不可用。' }, 404);
        }
        if (pathname === '/api/site' && method === 'GET') {
          const row = await db.prepare(`SELECT ${profileColumns} FROM site_profile WHERE id = 1`).first();
          return json(profile(row));
        }
        const banner = pathname.match(/^\/api\/site\/banner\/([\da-f-]{36})$/);
        if (banner && (method === 'GET' || method === 'HEAD')) {
          const row = await db.prepare('SELECT banner AS image, banner_mime AS mime FROM site_profile WHERE id = 1 AND banner_revision = ?')
            .bind(banner[1]).first();
          return imageResponse(row, method);
        }
        if (pathname === '/api/entries' && method === 'GET') {
          const start = searchParams.get('offset') ?? '0';
          if (!/^\d{1,7}$/.test(start)) fail('分页参数无效。');
          const { results } = await db.prepare(`SELECT ${metadata} FROM entries ORDER BY created_at DESC, id DESC LIMIT 61 OFFSET ?`)
            .bind(Number(start)).all();
          return json({ entries: results.slice(0, 60).map(entry), more: results.length > 60 });
        }
        const image = pathname.match(/^\/api\/images\/([\da-f-]{36})\/([\da-f-]{36})$/);
        if (image && (method === 'GET' || method === 'HEAD')) {
          const row = await db.prepare('SELECT image, mime FROM entries WHERE id = ? AND image_revision = ?').bind(image[1], image[2]).first();
          return imageResponse(row, method);
        }
        const inline = pathname.match(imagePath);
        if (inline && (method === 'GET' || method === 'HEAD')) {
          const image = db.prepare('SELECT bytes, mime FROM entry_body_images WHERE entry_id = ? AND id = ?')
            .bind(inline[1], inline[2]).first();
          if (!image) return json({ error: '图片不存在。' }, 404);
          return new Response(method === 'HEAD' ? null : image.bytes, {
            headers: { ...headers, 'Content-Type': image.mime, 'Cache-Control': 'private, no-store' }
          });
        }
        const audio = pathname.match(audioPath);
        if (audio && (method === 'GET' || method === 'HEAD')) return serveAudio(request, db, audio[1], audio[2]);
        const id = pathname.match(entryId)?.[1];
        if (id && method === 'GET') {
          const row = await db.prepare(`SELECT ${entryDetails} FROM entries WHERE id = ?`).bind(id).first();
          return row ? json(describeEntry(db, row)) : json({ error: '这篇碎碎念已不存在。' }, 404);
        }
        const session = openSession(request);
        const configuredOwner = env.SITE_OWNER_EMAIL?.trim().toLowerCase();
        const visitor = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
        const hostedOwner = Boolean(configuredOwner && visitor === configuredOwner &&
          request.headers.get('oai-authenticated-user-id'));
        if (pathname === '/api/studio' || pathname.startsWith('/api/studio/')) {
          if (!session && !hostedOwner) return json({ error: '请先从站长入口登录。' }, 401);
          if (method !== 'GET' && request.headers.get('X-Yorunote-Manage') !== '1') {
            return json({ error: '请从站长入口操作。' }, 403);
          }
          return await studioRequest(request, db, new URL(request.url), { json, fail, headers, readForm, readImageFile });
        }
        if (pathname === '/api/admin' && method === 'GET') {
          return json({ hosted: hostedOwner, authenticated: Boolean(session) });
        }
        const login = pathname === '/api/admin' && method === 'POST';
        const logout = pathname === '/api/admin' && method === 'DELETE';
        const saveProfile = pathname === '/api/site' && method === 'PUT';
        const create = pathname === '/api/entries' && method === 'POST';
        const stageImage = method === 'PUT' && pathname.match(draftPath)?.[1];
        const edit = id && method === 'PUT';
        const changeLayout = id && method === 'PATCH';
        const remove = id && method === 'DELETE';
        if (!login && !logout && !saveProfile && !create && !edit && !changeLayout && !remove && !stageImage) return json({ error: '接口不存在。' }, 404);
        if (request.headers.get('X-Yorunote-Manage') !== '1') return json({ error: '请从站长入口操作。' }, 403);
        if (logout) {
          if (session) sessions.delete(session);
          return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request) });
        }
        if (!hostedOwner && (!session || login)) {
          if ((env.ADMIN_KEY?.length ?? 0) < 32) return json({ error: '当前账号没有管理权限，或站长密钥尚未配置。' }, 403);
          if (!(await matchesKey(request, env.ADMIN_KEY))) return json({ error: '后台访问密钥不正确。' }, 401);
        }

        if (login) {
          // A browser session lets a signed-in author follow links to posts and keep editing.
          if (session) sessions.delete(session);
          const now = Date.now();
          for (const [token, expires] of sessions) if (expires <= now) sessions.delete(token);
          const token = crypto.randomUUID();
          const seconds = 8 * 60 * 60;
          sessions.set(token, now + seconds * 1000);
          return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, token, seconds) });
        }
        if (saveProfile) return await updateProfile(request, db);
        if (remove) {
          const result = await db.prepare('DELETE FROM entries WHERE id = ?').bind(id).run();
          return result.meta.changes ? json({ ok: true }) : json({ error: '这条收藏已不存在。' }, 404);
        }
        if (stageImage) {
          const form = await readForm(request);
          const image = await readImageFile(form.get('image'));
          if (!image) fail('请选择一张正文图片。');
          const time = Date.now();
          db.prepare('DELETE FROM entry_image_drafts WHERE created_at < ?').bind(time - draftLifetime).run();
          db.prepare(`INSERT INTO entry_image_drafts (id, bytes, mime, created_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET bytes = excluded.bytes, mime = excluded.mime, created_at = excluded.created_at`)
            .bind(stageImage, image.bytes, image.mime, time).run();
          return json({ ok: true });
        }
        if (changeLayout) {
          const form = await readForm(request);
          const version = form.get('version');
          let positions;
          try { positions = JSON.parse(form.get('positions')); }
          catch { fail('图片排版格式无效。'); }
          return json(db.transaction(() => saveImageLayout(db, id, version || null, positions)));
        }
        const item = await readEntry(request);
        const saved = db.transaction(() => saveEntry(db, item, id));
        return json(saved, create ? 201 : 200);
      } catch (error) {
        if (error.status) return json({ error: error.message }, error.status);
        console.error('Database request failed:', error);
        return json({ error: '数据库暂不可用，请稍后重试。' }, 503);
      }
    }
  };
}

export { createApp };
