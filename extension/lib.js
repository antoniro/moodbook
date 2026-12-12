// Pure helpers for the Moodbook extension: no chrome.* calls here, so they can be unit-tested with `node --test`.

export const DEFAULT_SERVER = 'http://127.0.0.1:4610';
export const DEFAULT_RECORD_SECONDS = 15;
export const MIN_RECORD_SECONDS = 3;
export const MAX_RECORD_SECONDS = 60;
/** Full-page and tall-element captures stop at this many CSS pixels. */
export const MAX_CAPTURE_HEIGHT = 16000;
/** Keep the screenshot below this many device pixels on its longest side (the vault stores at most 16000 px tall). */
export const MAX_DEVICE_PX = 16000;

// ---- settings ------------------------------------------------------------

/** Cleans what the user typed as the server address: adds http://, drops a trailing slash. */
export function normalizeServerUrl(input) {
  let s = String(input || '').trim();
  if (!s) return DEFAULT_SERVER;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function itemUrl(server, id) {
  return `${server}/#item/${encodeURIComponent(id)}`;
}

/** Parses a whole-number recording length in seconds, or returns null when invalid. */
export function normalizeRecordSeconds(input) {
  if (input === '' || input === null || input === undefined) return DEFAULT_RECORD_SECONDS;
  const text = String(input).trim();
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return n >= MIN_RECORD_SECONDS && n <= MAX_RECORD_SECONDS ? n : null;
}

// ---- pages we cannot capture --------------------------------------------

const SCRIPT_MODES = new Set(['record', 'region', 'element', 'image-box']);

/**
 * Returns a plain-language reason when `mode` cannot work on the page at `url`, or '' when it can.
 * Modes: record | visible | region | element | fullpage | image-box (the on-screen box of an image).
 */
export function blockedReason(url, mode) {
  let u;
  // Without access to a tab the browser hides its address: that happens on browser pages and the Web Store.
  try { u = new URL(String(url || '')); } catch { return 'Moodbook cannot capture this page. Browser pages (settings, new tab, the Web Store) are off-limits to extensions.'; }
  const scheme = u.protocol.replace(':', '');
  const browserPages = ['chrome', 'brave', 'edge', 'about', 'devtools', 'chrome-extension', 'chrome-search', 'chrome-untrusted', 'view-source'];
  if (browserPages.includes(scheme) && !(scheme === 'about' && u.pathname === 'blank')) {
    return 'Browser pages (like settings or the new-tab page) cannot be captured. Open a website and try again.';
  }
  const store = (u.hostname === 'chromewebstore.google.com')
    || (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'));
  if (store) return 'The browser does not let extensions capture the Web Store. Use a desktop screenshot instead.';
  if (scheme !== 'http' && scheme !== 'https' && scheme !== 'file' && scheme !== 'about') {
    return 'This kind of page cannot be captured.';
  }
  const isPdf = /\.pdf$/i.test(u.pathname);
  if (isPdf && mode !== 'visible') {
    return 'In the PDF viewer only "Visible area" works.';
  }
  if (scheme === 'file' && (SCRIPT_MODES.has(mode) || mode === 'fullpage')) {
    return 'For local files, turn on "Allow access to file URLs" for Moodbook in the extensions page, or use "Visible area".';
  }
  return '';
}

// ---- geometry ------------------------------------------------------------

/**
 * Converts a rectangle in CSS pixels (relative to the visible viewport) into a crop box in the screenshot's pixels.
 * The scale is taken from the screenshot itself (image width / viewport width), which already includes
 * devicePixelRatio and browser zoom; `dpr` is only a fallback. Returns integers clamped to the image, or null if empty.
 */
export function cropToDevice(rect, viewport, image, dpr = 1) {
  const scaleX = viewport?.width > 0 && image?.width > 0 ? image.width / viewport.width : dpr;
  const scaleY = viewport?.height > 0 && image?.height > 0 ? image.height / viewport.height : scaleX;
  let x0 = Math.floor(rect.x * scaleX);
  let y0 = Math.floor(rect.y * scaleY);
  let x1 = Math.ceil((rect.x + rect.width) * scaleX);
  let y1 = Math.ceil((rect.y + rect.height) * scaleY);
  x0 = clamp(x0, 0, image.width); x1 = clamp(x1, 0, image.width);
  y0 = clamp(y0, 0, image.height); y1 = clamp(y1, 0, image.height);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

// Use actual stream pixels at the current zoom. Keep VP8 dimensions even
// and bound the encoding cost of recording a large, high-DPI selection.
export function recordingCrop(rect, viewport, size) {
  const crop = cropToDevice(rect, viewport, size);
  if (!crop) return null;
  const scale = Math.min(1, 1920 / Math.max(crop.width, crop.height));
  const even = (n) => Math.max(2, 2 * Math.floor(n * scale / 2));
  return { ...crop, outputWidth: even(crop.width), outputHeight: even(crop.height) };
}

/** A rectangle from two drag points, in any direction. */
export function rectFromPoints(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/**
 * Clamps a clip (document CSS pixels) to the document and to the height cap.
 * Returns { clip, truncated } or null when nothing is left.
 */
export function clampClip(clip, doc, maxHeight = MAX_CAPTURE_HEIGHT) {
  const docW = Math.ceil(doc.width); const docH = Math.ceil(doc.height);
  const x = clamp(Math.floor(clip.x), 0, docW);
  const y = clamp(Math.floor(clip.y), 0, docH);
  const right = clamp(Math.ceil(clip.x + clip.width), 0, docW);
  const bottom = clamp(Math.ceil(clip.y + clip.height), 0, docH);
  let height = bottom - y;
  const width = right - x;
  if (width < 1 || height < 1) return null;
  const truncated = height > maxHeight;
  if (truncated) height = maxHeight;
  return { clip: { x, y, width, height }, truncated };
}

/** Clip for a full-page capture from Page.getLayoutMetrics. */
export function fullPageClip(metrics, maxHeight = MAX_CAPTURE_HEIGHT) {
  const size = metrics.cssContentSize || metrics.contentSize;
  return clampClip({ x: 0, y: 0, width: size.width, height: size.height }, { width: size.width, height: size.height }, maxHeight);
}

/** `scale` for Page.captureScreenshot so the image stays under MAX_DEVICE_PX on its longest side. */
export function screenshotScale(clip, dpr = 1, maxDevicePx = MAX_DEVICE_PX) {
  const longest = Math.max(clip.width, clip.height) * (dpr || 1);
  return longest > maxDevicePx ? maxDevicePx / longest : 1;
}

/**
 * Decides how to capture an element. `rect` is its getBoundingClientRect() (viewport CSS px), `scroll` the window
 * scroll position. If it fits on screen we crop a normal screenshot; otherwise we use the full-page method with a clip
 * in document coordinates.
 */
export function elementPlan(rect, viewport, scroll, doc) {
  if (!(rect.width >= 1 && rect.height >= 1)) return null;
  const fits = rect.width <= viewport.width && rect.height <= viewport.height;
  const onScreen = rect.x >= -0.5 && rect.y >= -0.5 && rect.x + rect.width <= viewport.width + 0.5 && rect.y + rect.height <= viewport.height + 0.5;
  if (fits && onScreen) return { method: 'crop', rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
  const docClip = { x: rect.x + scroll.x, y: rect.y + scroll.y, width: rect.width, height: rect.height };
  const clamped = clampClip(docClip, doc);
  if (!clamped) return null;
  return { method: 'fullpage', ...clamped };
}

// Limit the download even when a site omits Content-Length or serves an endless stream.
export async function readMedia(res, video, limit = 60 * 1024 * 1024) {
  if (!res.ok || !res.body || res.status === 206) throw new Error('Could not download the complete file.');
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  const tooLarge = async () => {
    await reader.cancel();
    throw new RangeError(errorMessage(413));
  };
  if (Number(res.headers.get('content-length')) > limit) return tooLarge();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) return tooLarge();
    chunks.push(value);
  }

  // Some hosts return application/octet-stream or include extra MIME parameters.
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  const blob = new Blob(chunks, { type });
  const head = new Uint8Array(await blob.slice(0, 128).arrayBuffer());
  const signature = String.fromCharCode(...head);
  if (!video) return signature.startsWith('GIF8') ? blob.slice(0, size, 'image/gif') : blob;
  if (/^ftyp(isom|iso[2-9]|mp4[12]|avc1|M4V |dash|MSNV)/.test(signature.slice(4))) return blob.slice(0, size, 'video/mp4');
  if (signature.startsWith('\x1a\x45\xdf\xa3') && signature.includes('webm', 4)) return blob.slice(0, size, 'video/webm');
  throw new Error('Choose a direct MP4 or WebM video file.');
}

// ---- talking to the vault --------------------------------------------------

/** Body for POST /api/items. An empty collection means the Inbox, so it is left out. */
export function buildPayload({ image, sourceUrl = '', pageTitle = '', captureType, collection = '', note = '' }) {
  const body = { image, sourceUrl, pageTitle, captureType };
  if (collection) body.collection = collection;
  const n = String(note || '').trim();
  if (n) body.note = n;
  return body;
}

/** Whether a failed send is worth trying again later (network down, server error, token not set yet...). */
export function isRetryable(status) {
  if (!status) return true; // network error / server not running
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

/** Plain-language message for a failed request. `status` 0 means the server could not be reached. */
export function errorMessage(status, serverMessage, server) {
  if (!status) return `Can't reach Moodbook at ${server}. Is the server running?`;
  if (status === 401 || status === 403) return 'Moodbook refused the token. Paste it again in the extension options.';
  if (status === 413) return 'This file is too large for Moodbook (60 MiB max).';
  return serverMessage || `Moodbook answered with an error (${status}).`;
}

// ---- retry queue ---------------------------------------------------------
// The index is a small array kept in storage; each entry's payload is stored under its own key so
// counting and listing the queue never loads the images.

export const QUEUE_INDEX_KEY = 'queueIndex';
export const queueKey = (id) => `queue:${id}`;

export function newQueueId(now = Date.now(), rand = Math.random) {
  return `${now.toString(36)}-${Math.floor(rand() * 1e9).toString(36)}`;
}

export function queueAdd(index, entry) {
  const list = Array.isArray(index) ? index.filter((e) => e.id !== entry.id) : [];
  list.push({ attempts: 0, lastError: '', stuck: false, ...entry });
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export function queueRemove(index, id) {
  return (index || []).filter((e) => e.id !== id);
}

/** Records a failed attempt. Errors that retrying will not fix (bad image, too large) mark the entry stuck. */
export function queueMarkFailed(index, id, { error, status }, now = Date.now()) {
  return (index || []).map((e) => (e.id === id
    ? { ...e, attempts: (e.attempts || 0) + 1, lastError: error, lastTry: now, stuck: !isRetryable(status) }
    : e));
}

/** Entries to send now, oldest first. Automatic retries skip stuck entries; "Retry now" includes them. */
export function queueDue(index, { includeStuck = false } = {}) {
  return (index || []).filter((e) => includeStuck || !e.stuck).sort((a, b) => a.createdAt - b.createdAt);
}

export function badgeText(count) {
  if (!count) return '';
  return count > 99 ? '99+' : String(count);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
