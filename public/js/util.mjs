// Pure helpers (no DOM), shared by the page and the tests.

const LIST_VIEWS = ['all', 'inbox', 'starred', 'collection'];

/** "#c/dither-mono" → { view: 'collection', slug: 'dither-mono' }. Unknown hashes fall back to Everything. */
export function parseRoute(hash) {
  const h = String(hash || '').replace(/^#\/?/, '');
  if (!h || h === 'all') return { view: 'all' };
  if (h === 'inbox' || h === 'starred' || h === 'prefs') return { view: h };
  let m = /^c\/(.+)$/.exec(h);
  if (m) return { view: 'collection', slug: safeDecode(m[1]) };
  m = /^item\/(.+)$/.exec(h);
  if (m) return { view: 'item', id: safeDecode(m[1]) };
  return { view: 'all' };
}

export function routeHash(route) {
  switch (route?.view) {
    case 'collection': return `#c/${encodeURIComponent(route.slug)}`;
    case 'item': return `#item/${encodeURIComponent(route.id)}`;
    case 'inbox': case 'starred': case 'prefs': return `#${route.view}`;
    default: return '#all';
  }
}

export const isListView = (view) => LIST_VIEWS.includes(view);

/** Value of the `collection` query parameter of GET /api/items for a list route. */
export function collectionParam(route) {
  if (route?.view === 'inbox' || route?.view === 'starred') return route.view;
  if (route?.view === 'collection') return route.slug;
  return '';
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// Calm, distinct dot colours; each collection keeps the same one forever (derived from its slug).
// Soft, slightly desaturated tones that read on near-black; none sits near the turquoise accent.
export const DOT_COLORS = ['#f08a7e', '#e8b26a', '#d9cf7a', '#a6c47e', '#7fb0ef', '#9a9cf0', '#c49ae8', '#ec8fc0', '#c9ad8f', '#9aa5b4', '#e7a0a0'];
export const INBOX_COLOR = '#6c6f73';

export function dotColor(slug) {
  if (!slug) return INBOX_COLOR;
  let h = 2166136261;
  for (const ch of String(slug)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return DOT_COLORS[h % DOT_COLORS.length];
}

/** The name shown for a reference: the owner's title, else the AI's, else the page title. */
export function itemTitle(item) {
  return (item?.title || item?.ai?.title || item?.pageTitle || '').trim() || 'Untitled';
}

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** Only http(s) links are rendered as clickable sources. */
export function isWebUrl(url) {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch { return false; }
}

export function plural(n, word, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

export function formatDate(iso, locale = undefined) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

const CAPTURE_TYPES = {
  visible: 'Visible part of a page',
  region: 'Selected area',
  element: 'Page element',
  fullpage: 'Full page',
  record: 'Recorded area',
  video: 'Video from a page',
  image: 'Image from a page',
  desktop: 'Desktop screenshot',
  upload: 'Added by hand',
};
export const captureTypeLabel = (type) => CAPTURE_TYPES[type] || type || 'Unknown';

/** "Mono, serif ,mono" → ['mono', 'serif'] (same cleaning as the server). */
export function parseTags(text) {
  const list = Array.isArray(text) ? text : String(text || '').split(',');
  return [...new Set(list.map((t) => String(t).trim().toLowerCase()).filter(Boolean))];
}

/** Adds or removes an id from the compare selection, never holding more than `max`. */
export function toggleSelection(selected, id, max = 3) {
  const next = new Set(selected);
  if (next.has(id)) { next.delete(id); return { selected: next, ok: true }; }
  if (next.size >= max) return { selected: next, ok: false };
  next.add(id);
  return { selected: next, ok: true };
}

/** Previous and next reference around `id` in the list being browsed. */
export function neighbours(items, id) {
  const index = items.findIndex((i) => i.id === id);
  if (index < 0) return { index: -1, prev: null, next: null };
  return { index, prev: items[index - 1] || null, next: items[index + 1] || null };
}

export function debounce(fn, ms) {
  let t;
  const wrapped = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

/** Images and videos from a DataTransfer-like file list (drop or paste). */
export function mediaFiles(files) {
  return [...(files || [])].filter((f) => f && /^(image\/|video\/(mp4|webm)$)/.test(f.type));
}

function cleanLine(text, max = 0) {
  const flat = String(text || '').replace(/[`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!max || flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** Portable plain-text/Markdown snippet for pasting selected Moodbook references into a coding agent. */
export function formatAgentReferences(items, nameOfCollection = (slug) => slug || 'Inbox') {
  const list = (items || []).filter((item) => item?.id);
  if (!list.length) return '';
  const head = list.length === 1
    ? 'Moodbook reference. Check my preferences and inspect the actual file before designing:'
    : `Moodbook references (${list.length}). Check my preferences and inspect the actual files before designing:`;
  const entries = list.map((item, idx) => {
    const title = cleanLine(itemTitle(item), 120) || 'Untitled';
    const format = item.motionFormat ? ` [${String(item.motionFormat).toUpperCase()}]` : '';
    const col = cleanLine(nameOfCollection(item.collection), 80) || 'Inbox';
    const lines = [`${idx + 1}. \`${item.id}\` — ${title}${format} · ${col}`];
    const note = cleanLine(item.note, 200);
    if (note) lines.push(`   Note: ${note}`);
    if (isWebUrl(item.sourceUrl)) lines.push(`   Source: ${item.sourceUrl}`);
    return lines.join('\n');
  });
  const ids = list.map((item) => item.id).join(' ');
  return `${head}\n\n${entries.join('\n')}\n\nmoodbook show ${ids}`;
}
