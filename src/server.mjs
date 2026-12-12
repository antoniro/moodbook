import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT, HOST, VAULT_DIR, extensionToken, newAi, describeSetup, readSettings, writeSettings, DESCRIBE_CHOICES, ENGINES, EFFORTS } from './config.mjs';
import * as store from './store.mjs';
import { storeImage, decodeDataUrl, ensureThumb } from './images.mjs';
import { enqueue, enqueuePending, setDescribeListener } from './describe.mjs';
import * as sync from './sync.mjs';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MAX_BODY = 81 * 1024 * 1024; // 60 MiB encoded as base64, plus metadata
const TYPES = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.gif': 'image/gif', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

// ---- live updates (Server-Sent Events) so open tabs refresh when something is captured ----
const listeners = new Set();
function broadcast(event, data = {}) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listeners) res.write(msg);
}

function changed(event, data) {
  broadcast(event, data);
  sync.changed();
}

// ---- request safety ------------------------------------------------------
// The server listens on this machine only. Pages from other websites must not be able to read or change the
// vault, so: the Host must be ours, and changes must come from the vault's own page, the CLI (no Origin), or the
// browser extension carrying its token.
function hostAllowed(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  const extra = (process.env.MOODBOOK_ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return ['127.0.0.1', 'localhost', '[::1]', ...extra].includes(host) || host.endsWith('.ts.net');
}

function originKind(req) {
  const origin = req.headers.origin;
  if (!origin) return 'none';
  if (origin.startsWith('chrome-extension://')) return 'extension';
  try {
    const o = new URL(origin);
    if (o.host === req.headers.host) return 'self';
  } catch { /* bad origin */ }
  return 'foreign';
}

function writeAllowed(req) {
  const kind = originKind(req);
  if (kind === 'self') return true;
  if (kind === 'none') return req.headers['sec-fetch-site'] === undefined || req.headers['sec-fetch-site'] === 'same-origin' || req.headers['sec-fetch-site'] === 'none';
  if (kind === 'extension') return req.headers['x-vault-token'] === extensionToken();
  return false;
}

// ---- helpers --------------------------------------------------------------
function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'content-type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}

function corsHeaders(req) {
  return originKind(req) === 'extension'
    ? { 'access-control-allow-origin': req.headers.origin, 'access-control-allow-headers': 'content-type, x-vault-token', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS', vary: 'origin' }
    : {};
}

async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Upload is too large (60 MiB per file).'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw Object.assign(new Error('Body is not valid JSON.'), { status: 400 }); }
}

async function serveFile(res, file, { immutable = false, req } = {}) {
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) throw new Error('not a file');
    let start = 0, end = stat.size - 1;
    const range = req?.headers.range;
    const headers = {};
    if (req) headers['accept-ranges'] = 'bytes';
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) return send(res, 416, '', { 'content-range': `bytes */${stat.size}` });
      start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
      if (start > end) return send(res, 416, '', { 'content-range': `bytes */${stat.size}` });
      headers['content-range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    res.writeHead(range ? 206 : 200, {
      ...headers,
      'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
      'content-length': end - start + 1,
      'cache-control': immutable ? 'private, max-age=86400' : 'no-cache',
    });
    if (req?.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file, range ? { start, end } : {});
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy()).pipe(res);
  } catch {
    send(res, 404, 'Not found');
  }
}

/** Shape sent to the page: adds image URLs (with a version so edits bust the cache). */
function present(item) {
  const v = encodeURIComponent(item.updatedAt);
  return { ...item, motionUrl: item.motionFormat && `/images/${item.id}/original`, imageUrl: `/images/${item.id}/full?v=${v}`, thumbUrl: `/images/${item.id}/thumb?v=${v}`, path: item.motionFormat ? store.motionPath(item.id, item.motionFormat) : store.imagePath(item.id) };
}

// ---- add a reference (used by the page, the extension and the CLI) ---------
/** What the web app needs to show the AI description choice. */
function aiSettings() {
  const settings = readSettings();
  const setup = describeSetup({ settings });
  return {
    describe: settings.describe || 'auto',
    describeModel: settings.describeModel || '',
    describeEffort: settings.describeEffort || '',
    efforts: EFFORTS,
    engines: Object.fromEntries(Object.entries(ENGINES).map(([k, e]) => [k, { label: e.label, installed: setup.installed[k], defaultModel: e.defaultModel, defaultEffort: e.defaultEffort }])),
    active: { engine: setup.engine, model: setup.model, effort: setup.effort, reason: setup.reason, fromEnv: setup.fromEnv },
  };
}

export async function addReference({ image, title = '', sourceUrl = '', pageTitle = '', captureType = 'upload', collection = null, tags = [], note = '' }) {
  const buf = Buffer.isBuffer(image) ? image : decodeDataUrl(image);
  if (!buf) throw Object.assign(new Error('Send the image or video as a data: URL in "image".'), { status: 400 });
  const id = store.newId();
  try {
    const media = await storeImage(id, buf);
    const slug = collection ? await store.resolveCollection(collection, { create: true }) : null;
    const item = await store.saveItem({
      id, title: String(title).slice(0, 200), sourceUrl: String(sourceUrl).slice(0, 2000), pageTitle: String(pageTitle).slice(0, 300),
      captureType, collection: slug, tags: store.cleanTags(tags), note: String(note),
      capturedAt: new Date().toISOString(), ...media, machine: os.hostname(), ai: newAi(),
    });
    enqueue(id);
    changed('item', { id, action: 'added' });
    return item;
  } catch (err) {
    await store.deleteItem(id);
    throw err;
  }
}

// ---- routes --------------------------------------------------------------
async function route(req, res) {
  const url = new URL(req.url, 'http://local');
  const p = url.pathname;
  const m = req.method;
  const cors = corsHeaders(req);

  if (!hostAllowed(req)) return send(res, 403, 'Unknown host');
  if (m === 'OPTIONS') {
    if (originKind(req) !== 'extension') return send(res, 403, 'Not allowed');
    res.writeHead(204, cors); return res.end();
  }
  if (m !== 'GET' && m !== 'HEAD' && !writeAllowed(req)) return send(res, 403, { error: 'This request is not allowed to change your library.' }, cors);
  if (p.startsWith('/api/') && originKind(req) === 'foreign') return send(res, 403, { error: 'Not allowed.' });

  // live updates
  if (p === '/api/events' && m === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    listeners.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(ping); listeners.delete(res); });
    return;
  }

  if (p === '/api/health') return send(res, 200, { ok: true, vault: VAULT_DIR, host: os.hostname(), sync: sync.status, describe: describeSetup().engine}, cors);

  // The extension calls this with its token to check it is set up correctly.
  if (p === '/api/extension/check' && m === 'POST') return send(res, 200, { ok: true }, cors);

  if (p === '/api/stats' && m === 'GET') return send(res, 200, await store.stats(), cors);

  if (p === '/api/items' && m === 'GET') {
    const items = await store.search({ q: url.searchParams.get('q') || '', collection: url.searchParams.get('collection') || undefined, tag: url.searchParams.get('tag') || undefined, sort: url.searchParams.get('sort') || 'newest' });
    return send(res, 200, { items: items.map(present) }, cors);
  }

  if (p === '/api/items' && m === 'POST') {
    const body = await readJson(req);
    const item = await addReference(body);
    return send(res, 201, { item: present(item) }, cors);
  }

  let mm = /^\/api\/items\/([^/]+)$/.exec(p);
  if (mm) {
    const id = mm[1];
    if (m === 'GET') { const item = await store.getItem(id); return item ? send(res, 200, { item: present(item) }, cors) : send(res, 404, { error: 'Not found' }, cors); }
    if (m === 'PATCH') {
      const body = await readJson(req);
      if (body.collection) body.collection = await store.resolveCollection(body.collection, { create: true });
      const item = await store.updateItem(id, body);
      if (!item) return send(res, 404, { error: 'Not found' }, cors);
      changed('item', { id, action: 'updated' });
      return send(res, 200, { item: present(item) }, cors);
    }
    if (m === 'DELETE') {
      const ok = await store.deleteItem(id);
      changed('item', { id, action: 'deleted' });
      return send(res, ok ? 200 : 404, { ok }, cors);
    }
  }

  mm = /^\/api\/items\/([^/]+)\/describe$/.exec(p);
  if (mm && m === 'POST') {
    const item = await store.getItem(mm[1]);
    if (!item) return send(res, 404, { error: 'Not found' });
    const setup = describeSetup();
    if (!setup.engine) return send(res, 409, { error: setup.reason });
    await store.updateItem(item.id, { ai: { status: 'pending' } });
    enqueue(item.id);
    changed('item', { id: item.id, action: 'updated' });
    return send(res, 202, { ok: true });
  }

  if (p === '/api/collections' && m === 'GET') return send(res, 200, { collections: (await store.stats()).collections }, cors);
  if (p === '/api/collections' && m === 'POST') {
    const body = await readJson(req);
    if (!String(body.name || '').trim()) return send(res, 400, { error: 'A collection needs a name.' });
    const col = await store.addCollection(body);
    changed('collections');
    return send(res, 201, { collection: col }, cors);
  }
  mm = /^\/api\/collections\/([^/]+)$/.exec(p);
  if (mm) {
    if (m === 'PATCH') { const col = await store.updateCollection(mm[1], await readJson(req)); changed('collections'); return col ? send(res, 200, { collection: col }) : send(res, 404, { error: 'Not found' }); }
    if (m === 'DELETE') { const ok = await store.deleteCollection(mm[1]); changed('collections'); return send(res, ok ? 200 : 404, { ok }); }
  }

  if (p === '/api/settings' && m === 'GET') return send(res, 200, aiSettings());
  if (p === '/api/settings' && m === 'PUT') {
    const body = await readJson(req);
    const patch = {};
    if (body.describe !== undefined) {
      if (!DESCRIBE_CHOICES.includes(body.describe)) return send(res, 400, { error: `describe must be one of ${DESCRIBE_CHOICES.join(', ')}` });
      patch.describe = body.describe;
    }
    if (body.describeModel !== undefined) patch.describeModel = String(body.describeModel).trim().slice(0, 100);
    if (body.describeEffort !== undefined) {
      if (body.describeEffort && !EFFORTS.includes(body.describeEffort)) return send(res, 400, { error: `describeEffort must be empty or one of ${EFFORTS.join(', ')}` });
      patch.describeEffort = body.describeEffort;
    }
    writeSettings(patch);
    changed('settings');
    return send(res, 200, aiSettings());
  }
  if (p === '/api/preferences' && m === 'GET') return send(res, 200, { text: await store.readPreferences() });
  if (p === '/api/preferences' && m === 'PUT') { const body = await readJson(req); await store.writePreferences(body.text ?? ''); changed('preferences'); return send(res, 200, { ok: true }); }

  if (p === '/api/sync' && m === 'GET') return send(res, 200, sync.status);
  if (p === '/api/sync' && m === 'POST') { const s = await sync.syncNow(); return send(res, 200, s); }

  // images
  mm = /^\/images\/([^/]+)\/(full|thumb|original)$/.exec(p);
  if (mm && (m === 'GET' || m === 'HEAD')) {
    if (!store.isValidId(mm[1])) return send(res, 404, 'Not found');
    if (mm[2] === 'original') {
      const item = await store.getItem(mm[1]);
      if (!item?.motionFormat) return send(res, 404, 'Not found');
      return serveFile(res, store.motionPath(item.id, item.motionFormat), { immutable: true, req });
    }
    const file = mm[2] === 'thumb' ? await ensureThumb(mm[1]).catch(() => null) : store.imagePath(mm[1]);
    return file ? serveFile(res, file, { immutable: true, req }) : send(res, 404, 'Not found');
  }

  // the web app
  if (m === 'GET' && !p.startsWith('/api/')) {
    const rel = p === '/' ? 'index.html' : decodeURIComponent(p).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'Not found');
    if (fs.existsSync(file)) return serveFile(res, file);
    return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  }
  return send(res, 404, { error: 'Not found' }, cors);
}

export async function startServer() {
  store.ensureVault();
  extensionToken();
  setDescribeListener((id) => broadcast('item', { id, action: 'updated' }));
  await sync.initSync(() => { store.invalidate(); broadcast('reload'); });

  // Notice references added or edited outside the server (CLI writing directly, git pull, manual edits).
  let debounce;
  try {
    fs.watch(store.ITEMS_DIR, { recursive: true }, (_e, file) => {
      if (file && (file.endsWith('.tmp') || file.endsWith('thumb.webp'))) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => { store.invalidate(); broadcast('reload'); sync.changed(); }, 400);
    });
  } catch { /* watching is a nicety */ }

  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, HOST, resolve); });
  console.log(`Moodbook running at http://${HOST}:${PORT}  (library: ${VAULT_DIR})`);
  enqueuePending();
  return server;
}

export function createServer() {
  return http.createServer((req, res) => {
    route(req, res).catch((err) => {
      if (!err.status) console.error(err);
      if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Something went wrong on the Moodbook server.' }, corsHeaders(req));
      else res.end();
    });
  });
}
