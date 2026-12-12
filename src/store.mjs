// The vault on disk:
//   <VAULT_DIR>/items/<id>/item.json   one reference (metadata)
//   <VAULT_DIR>/items/<id>/image.webp  picture or still preview
//   <VAULT_DIR>/items/<id>/original.*  original GIF, MP4 or WebM
//   <VAULT_DIR>/items/<id>/thumb.webp  grid thumbnail (rebuilt when missing, not synced)
//   <VAULT_DIR>/collections.json       collection names and descriptions
//   <VAULT_DIR>/preferences.md         "My preferences": what you like, in your words
// One folder per reference, so two machines adding at the same time never touch the same file.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { VAULT_DIR } from './config.mjs';

export const ITEMS_DIR = path.join(VAULT_DIR, 'items');
const COLLECTIONS_FILE = path.join(VAULT_DIR, 'collections.json');
const PREFERENCES_FILE = path.join(VAULT_DIR, 'preferences.md');

const DEFAULT_PREFERENCES = `# My preferences

Write here, in your own words, what you like and dislike in web design.
Coding agents read this (moodbook prefs) before they look at your references.

## I like

-

## I avoid

-
`;

export function ensureVault() {
  fs.mkdirSync(ITEMS_DIR, { recursive: true });
  if (!fs.existsSync(COLLECTIONS_FILE)) writeJsonSync(COLLECTIONS_FILE, []);
  if (!fs.existsSync(PREFERENCES_FILE)) fs.writeFileSync(PREFERENCES_FILE, DEFAULT_PREFERENCES);
  const gi = path.join(VAULT_DIR, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, 'items/*/thumb.webp\n.incoming/\n*.tmp\n');
}

function writeJsonSync(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

async function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
  await fsp.rename(tmp, file);
}

export function newId(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  return `${stamp}-${crypto.randomBytes(2).toString('hex')}`;
}

export const isValidId = (id) => typeof id === 'string' && /^[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$/.test(id);

export function slugify(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'collection';
}

export const itemDir = (id) => path.join(ITEMS_DIR, id);
export const imagePath = (id) => path.join(ITEMS_DIR, id, 'image.webp');
export const motionPath = (id, format) => path.join(itemDir(id), `original.${format}`);
export const thumbPath = (id) => path.join(ITEMS_DIR, id, 'thumb.webp');

// ---- items -------------------------------------------------------------

let cache = null; // Map<id, item>

export function invalidate() { cache = null; }

export async function allItems() {
  if (cache) return [...cache.values()];
  const map = new Map();
  let dirs = [];
  try { dirs = await fsp.readdir(ITEMS_DIR); } catch { /* empty vault */ }
  await Promise.all(dirs.filter(isValidId).map(async (id) => {
    try {
      const item = JSON.parse(await fsp.readFile(path.join(ITEMS_DIR, id, 'item.json'), 'utf8'));
      map.set(id, normalize({ ...item, id }));
    } catch { /* half-written or broken item: skip */ }
  }));
  cache = map;
  return [...map.values()];
}

export async function getItem(id) {
  if (!isValidId(id)) return null;
  await allItems();
  return cache.get(id) || null;
}

function normalize(item) {
  return {
    id: item.id,
    title: item.title || '',
    sourceUrl: item.sourceUrl || '',
    pageTitle: item.pageTitle || '',
    captureType: item.captureType || 'upload',
    capturedAt: item.capturedAt || new Date().toISOString(),
    updatedAt: item.updatedAt || item.capturedAt || new Date().toISOString(),
    collection: item.collection || null, // null = Inbox (not sorted yet)
    tags: Array.isArray(item.tags) ? item.tags : [],
    note: item.note || '',
    starred: Boolean(item.starred),
    ...(['gif', 'mp4', 'webm'].includes(item.motionFormat) && { motionFormat: item.motionFormat }),
    width: item.width || 0,
    height: item.height || 0,
    machine: item.machine || '',
    ai: item.ai || { status: 'pending' },
  };
}

export async function saveItem(item) {
  const clean = normalize(item);
  await fsp.mkdir(itemDir(clean.id), { recursive: true });
  await writeJson(path.join(itemDir(clean.id), 'item.json'), clean);
  if (cache) cache.set(clean.id, clean);
  return clean;
}

const EDITABLE = ['title', 'collection', 'tags', 'note', 'starred', 'sourceUrl'];

export async function updateItem(id, patch) {
  const item = await getItem(id);
  if (!item) return null;
  const next = { ...item };
  for (const key of EDITABLE) if (key in patch) next[key] = patch[key];
  if ('tags' in patch) next.tags = cleanTags(patch.tags);
  if (next.collection === '' || next.collection === 'inbox') next.collection = null;
  if (patch.ai) next.ai = patch.ai;
  next.updatedAt = new Date().toISOString();
  return saveItem(next);
}

export async function deleteItem(id) {
  if (!isValidId(id)) return false;
  await fsp.rm(itemDir(id), { recursive: true, force: true });
  if (cache) cache.delete(id);
  return true;
}

export function cleanTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || '').split(',');
  return [...new Set(list.map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 30);
}

// ---- collections -------------------------------------------------------

export async function listCollections() {
  try { return JSON.parse(await fsp.readFile(COLLECTIONS_FILE, 'utf8')); } catch { return []; }
}

export async function saveCollections(list) { await writeJson(COLLECTIONS_FILE, list); }

export async function addCollection({ name, description = '' }) {
  const list = await listCollections();
  let slug = slugify(name);
  const base = slug; let n = 2;
  while (list.some((c) => c.slug === slug)) slug = `${base}-${n++}`;
  const col = { slug, name: String(name).trim(), description: String(description || '').trim(), createdAt: new Date().toISOString() };
  list.push(col);
  await saveCollections(list);
  return col;
}

export async function updateCollection(slug, patch) {
  const list = await listCollections();
  const col = list.find((c) => c.slug === slug);
  if (!col) return null;
  if (patch.name !== undefined) col.name = String(patch.name).trim() || col.name;
  if (patch.description !== undefined) col.description = String(patch.description).trim();
  await saveCollections(list);
  return col;
}

/** Deleting a collection moves its references back to the Inbox; nothing is lost. */
export async function deleteCollection(slug) {
  const list = await listCollections();
  const next = list.filter((c) => c.slug !== slug);
  if (next.length === list.length) return false;
  await saveCollections(next);
  for (const item of await allItems()) if (item.collection === slug) await updateItem(item.id, { collection: null });
  return true;
}

/** Find a collection by slug or by name (case-insensitive); create it by name if asked. */
export async function resolveCollection(nameOrSlug, { create = false } = {}) {
  if (!nameOrSlug) return null;
  const list = await listCollections();
  const want = String(nameOrSlug).trim();
  const hit = list.find((c) => c.slug === want || c.name.toLowerCase() === want.toLowerCase() || c.slug === slugify(want));
  if (hit) return hit.slug;
  if (!create) return null;
  return (await addCollection({ name: want })).slug;
}

// ---- preferences -------------------------------------------------------

export async function readPreferences() {
  try { return await fsp.readFile(PREFERENCES_FILE, 'utf8'); } catch { return DEFAULT_PREFERENCES; }
}

export async function writePreferences(text) {
  await fsp.writeFile(PREFERENCES_FILE, String(text));
}

// ---- search ------------------------------------------------------------

function haystack(item, colName) {
  let host = '';
  try { host = item.sourceUrl ? new URL(item.sourceUrl).hostname.replace(/^www\./, '') : ''; } catch { /* not a URL */ }
  return {
    strong: [item.title, item.tags.join(' '), colName, item.note].join(' \n ').toLowerCase(),
    weak: [item.pageTitle, host, item.ai?.description, (item.ai?.tags || []).join(' '), item.ai?.palette, item.ai?.typography, item.ai?.layout, item.ai?.mood, item.captureType, item.motionFormat, item.motionFormat && 'motion', item.motionFormat && item.motionFormat !== 'gif' && 'video'].filter(Boolean).join(' \n ').toLowerCase(),
  };
}

/**
 * Every word must appear somewhere; matches in your own words (title, tags, note, collection) rank above
 * matches in the AI description. Quoted phrases are kept together.
 */
export async function search({ q = '', collection, tag, sort = 'newest', limit } = {}) {
  const cols = await listCollections();
  const colName = Object.fromEntries(cols.map((c) => [c.slug, c.name]));
  let items = await allItems();
  if (collection === 'inbox') items = items.filter((i) => !i.collection);
  else if (collection === 'starred') items = items.filter((i) => i.starred);
  else if (collection) items = items.filter((i) => i.collection === collection);
  if (tag) items = items.filter((i) => i.tags.includes(tag) || (i.ai?.tags || []).includes(tag));

  const terms = [...String(q).toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)].map((m) => m[1] || m[2]).filter(Boolean);
  let scored = items.map((item) => ({ item, score: 0 }));
  if (terms.length) {
    scored = scored.map(({ item }) => {
      const h = haystack(item, colName[item.collection] || 'inbox');
      let score = 0;
      for (const t of terms) {
        if (h.strong.includes(t)) score += 3;
        else if (h.weak.includes(t)) score += 1;
        else return { item, score: -1 };
      }
      return { item, score };
    }).filter((s) => s.score >= 0);
  }
  const byDate = (a, b) => b.item.capturedAt.localeCompare(a.item.capturedAt);
  if (terms.length && sort === 'relevance') scored.sort((a, b) => b.score - a.score || byDate(a, b));
  else if (sort === 'oldest') scored.sort((a, b) => -byDate(a, b));
  else if (sort === 'title') scored.sort((a, b) => a.item.title.localeCompare(b.item.title));
  else if (terms.length) scored.sort((a, b) => b.score - a.score || byDate(a, b));
  else scored.sort(byDate);
  const out = scored.map((s) => s.item);
  return limit ? out.slice(0, limit) : out;
}

export async function stats() {
  const items = await allItems();
  const cols = await listCollections();
  const counts = Object.fromEntries(cols.map((c) => [c.slug, 0]));
  let inbox = 0; let starred = 0;
  const tags = new Map();
  for (const i of items) {
    if (!i.collection) inbox++; else if (i.collection in counts) counts[i.collection]++; else inbox++;
    if (i.starred) starred++;
    for (const t of i.tags) tags.set(t, (tags.get(t) || 0) + 1);
  }
  return {
    total: items.length, inbox, starred,
    collections: cols.map((c) => ({ ...c, count: counts[c.slug] || 0 })),
    tags: [...tags.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
  };
}
