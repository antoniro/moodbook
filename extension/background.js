// Moodbook service worker: takes the screenshots, crops them, sends them to the local vault,
// and keeps anything that could not be sent in a retry queue.
import {
  DEFAULT_SERVER, DEFAULT_RECORD_SECONDS, normalizeServerUrl, normalizeRecordSeconds, itemUrl, blockedReason,
  cropToDevice, elementPlan, fullPageClip, clampClip, screenshotScale, buildPayload, isRetryable, errorMessage,
  QUEUE_INDEX_KEY, queueKey, newQueueId, queueAdd, queueRemove, queueMarkFailed, queueDue, badgeText, readMedia,
} from './lib.js';

const RETRY_ALARM = 'moodbook-retry';

// ---- settings ------------------------------------------------------------
async function settings() {
  const s = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER, token: '', lastCollection: '', recordSeconds: DEFAULT_RECORD_SECONDS,
  });
  return {
    server: normalizeServerUrl(s.serverUrl) || DEFAULT_SERVER,
    token: String(s.token || '').trim(),
    lastCollection: s.lastCollection || '',
    recordSeconds: normalizeRecordSeconds(s.recordSeconds) ?? DEFAULT_RECORD_SECONDS,
  };
}

// ---- vault requests --------------------------------------------------------
/** Calls the vault. Resolves to { ok, status, data, error } and never throws. status 0 = could not connect. */
async function vault(path, { method = 'GET', body } = {}) {
  const { server, token } = await settings();
  if (!token) return { ok: false, status: 403, error: 'No token yet. Paste the Moodbook token in the extension options.' };
  let res;
  try {
    res = await fetch(server + path, {
      method,
      headers: { 'X-Vault-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    return { ok: false, status: 0, error: errorMessage(0, '', server) };
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) return { ok: false, status: res.status, data, error: errorMessage(res.status, data?.error, server) };
  return { ok: true, status: res.status, data };
}

// ---- retry queue ---------------------------------------------------------
let queueLock = Promise.resolve();
/** Runs index updates one at a time so two saves cannot overwrite each other's changes. */
function withQueue(fn) {
  const run = queueLock.then(async () => {
    const { [QUEUE_INDEX_KEY]: index = [] } = await chrome.storage.local.get(QUEUE_INDEX_KEY);
    const next = await fn(index);
    if (next) await chrome.storage.local.set({ [QUEUE_INDEX_KEY]: next });
    return next || index;
  });
  queueLock = run.catch(() => {});
  return run;
}

async function queueIndex() {
  const { [QUEUE_INDEX_KEY]: index = [] } = await chrome.storage.local.get(QUEUE_INDEX_KEY);
  return index;
}

async function enqueue(payload, error, status) {
  const id = newQueueId();
  await chrome.storage.local.set({ [queueKey(id)]: payload });
  const index = await withQueue((list) => queueMarkFailed(
    queueAdd(list, { id, createdAt: Date.now(), captureType: payload.captureType, pageTitle: payload.pageTitle || payload.sourceUrl || '' }),
    id, { error, status },
  ));
  await refreshQueueState(index);
  return index.length;
}

async function refreshQueueState(index) {
  const list = index || await queueIndex();
  await chrome.action.setBadgeBackgroundColor({ color: '#3ce0cf' });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#062a26' });
  await chrome.action.setBadgeText({ text: badgeText(list.length) });
  await chrome.action.setTitle({ title: list.length ? `Moodbook: ${list.length} waiting to send` : 'Moodbook' });
  if (list.some((e) => !e.stuck)) {
    if (!(await chrome.alarms.get(RETRY_ALARM))) chrome.alarms.create(RETRY_ALARM, { periodInMinutes: 1 });
  } else {
    await chrome.alarms.clear(RETRY_ALARM);
  }
}

let flushing = null;
/** Tries to send everything waiting. Stops at the first connection failure (no point hammering a stopped server). */
function flushQueue({ includeStuck = false } = {}) {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0; let lastError = '';
    for (const entry of queueDue(await queueIndex(), { includeStuck })) {
      const key = queueKey(entry.id);
      const { [key]: payload } = await chrome.storage.local.get(key);
      if (!payload) { await withQueue((list) => queueRemove(list, entry.id)); continue; }
      const res = await vault('/api/items', { method: 'POST', body: payload });
      if (res.ok) {
        await withQueue((list) => queueRemove(list, entry.id));
        await chrome.storage.local.remove(key);
        sent++;
      } else {
        lastError = res.error;
        await withQueue((list) => queueMarkFailed(list, entry.id, { error: res.error, status: res.status }));
        if (isRetryable(res.status)) break;
      }
    }
    const index = await queueIndex();
    await refreshQueueState(index);
    return { sent, waiting: index.length, error: lastError };
  })().finally(() => { flushing = null; });
  return flushing;
}

/** Removes the captures that the vault keeps refusing (for example a broken or too-large image). */
async function discardStuck() {
  const stuck = (await queueIndex()).filter((e) => e.stuck).map((e) => e.id);
  const index = await withQueue((list) => list.filter((e) => !stuck.includes(e.id)));
  await chrome.storage.local.remove(stuck.map(queueKey));
  await refreshQueueState(index);
  return { discarded: stuck.length, waiting: index.length };
}

// ---- saving ----------------------------------------------------------------
/** Sends one capture; on failure keeps it in the queue. Returns what the user should be told. */
async function save(payload) {
  const res = await vault('/api/items', { method: 'POST', body: payload });
  if (res.ok) {
    const { server } = await settings();
    flushQueue().catch(() => {});
    return { ok: true, id: res.data.item.id, link: itemUrl(server, res.data.item.id) };
  }
  // Never drop a capture: even errors that retrying will not fix are kept (marked stuck) until the user discards them.
  const waiting = await enqueue(payload, res.error, res.status);
  const tail = isRetryable(res.status)
    ? `Kept it: it will be sent when Moodbook is back (${waiting} waiting).`
    : 'Kept it in the extension; open the popup to retry or discard it.';
  return { ok: false, queued: true, waiting, error: `${res.error} ${tail}` };
}

// ---- screenshots -----------------------------------------------------------
async function captureVisible(windowId) {
  try {
    return await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  } catch (err) {
    // Chrome allows about two captures per second.
    if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/.test(String(err?.message))) {
      await new Promise((r) => setTimeout(r, 600));
      return chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    }
    throw err;
  }
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'image/png'};base64,${btoa(bin)}`;
}

/** Crops a screenshot data URL. `rect` is in viewport CSS pixels; the crop happens in the screenshot's own pixels. */
async function cropDataUrl(dataUrl, rect, viewport, dpr) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const box = cropToDevice(rect, viewport, { width: bitmap.width, height: bitmap.height }, dpr);
  if (!box) { bitmap.close(); throw new Error('The selected area is empty.'); }
  const canvas = new OffscreenCanvas(box.width, box.height);
  canvas.getContext('2d').drawImage(bitmap, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
  bitmap.close();
  return blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}

const dbg = (target, method, params) => chrome.debugger.sendCommand(target, method, params);

/**
 * Full-page capture through the DevTools protocol. `getClip(metrics)` picks the area; it may be async.
 * Always detaches, even on errors or if the capture hangs.
 */
async function captureWithDebugger(tabId, getClip) {
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (err) {
    const msg = String(err?.message || err);
    if (/already attached/i.test(msg)) throw new Error('Another debugger (DevTools or an extension) is attached to this tab. Close it and try again.');
    throw new Error(`Full-page capture is not allowed here (${msg}).`);
  }
  let timer;
  try {
    const work = (async () => {
      const metrics = await dbg(target, 'Page.getLayoutMetrics');
      const picked = await getClip(metrics);
      if (!picked) throw new Error('Nothing to capture on this page.');
      const { clip, truncated } = picked;
      const dpr = metrics.cssVisualViewport && metrics.visualViewport
        ? (metrics.visualViewport.clientWidth / metrics.cssVisualViewport.clientWidth) || 1 : 1;
      const scale = screenshotScale(clip, dpr);
      const shot = await dbg(target, 'Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, fromSurface: true, clip: { ...clip, scale },
      });
      return { dataUrl: `data:image/png;base64,${shot.data}`, truncated };
    })();
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The page took too long to capture.')), 45000); });
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
    try { await chrome.debugger.detach(target); } catch { /* already gone (tab closed) */ }
  }
}

async function injectPicker(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content/picker.js'] });
}

async function callPicker(tabId, fn, ...args) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (name, a) => window.__moodbook?.[name]?.(...a),
    args: [fn, args],
  });
  return res?.result;
}

/** Takes our own toast off the page before a screenshot. Does nothing if the picker was never injected. */
async function hideOwnUi(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: () => window.__moodbook?.hideToast?.() });
  } catch { /* page cannot be scripted: nothing of ours is on it */ }
}

async function toast(tabId, text, kind = 'ok', link = '') {
  try {
    await injectPicker(tabId);
    await callPicker(tabId, 'toast', text, kind, link);
  } catch { /* page cannot be scripted: the popup or badge still tells the user */ }
}

function plainError(err) {
  const msg = String(err?.message || err || 'Something went wrong.');
  if (/Cannot access|cannot be scripted|chrome:\/\/|extensions gallery|Missing host permission/i.test(msg)) {
    return 'The browser does not let extensions work on this page.';
  }
  if (/activeTab|<all_urls>|permission/i.test(msg)) {
    return 'Moodbook has no access to this page yet. Click the toolbar button on the page first, then try again.';
  }
  return msg;
}

/** Saves a finished image and tells the user (toast + result for the popup). */
async function finish(tab, captureType, image, { collection, note, extra = '' }) {
  const payload = buildPayload({ image, sourceUrl: tab.url || '', pageTitle: tab.title || '', captureType, collection, note });
  const result = await save(payload);
  if (result.ok) await toast(tab.id, `Saved to Moodbook${extra}`, 'ok', result.link);
  else await toast(tab.id, result.error, 'error');
  await chrome.storage.session.set({ lastResult: { ...result, at: Date.now(), extra } });
  return { ...result, extra };
}

// ---- capture modes -----------------------------------------------------------
/**
 * Starts a capture. Visible area and full page finish here; select area and pick element finish when the
 * page reports what the user chose (message "tv-picked").
 */
async function startCapture(mode, tab, { collection, note } = {}) {
  const opts = { collection: collection ?? (await settings()).lastCollection, note: note || '' };
  const reason = blockedReason(tab?.url, mode);
  if (reason) {
    await toast(tab.id, reason, 'error');
    return { ok: false, error: reason };
  }
  try {
    if (recording) {
      const error = 'Finish the recording first. Enter saves it and Esc cancels.';
      if (recording.sender.tab.id !== tab.id) await toast(tab.id, error, 'error');
      return { ok: false, error };
    }
    if (mode === 'visible' || mode === 'fullpage') await hideOwnUi(tab.id);
    if (mode === 'visible') {
      const image = await captureVisible(tab.windowId);
      return await finish(tab, 'visible', image, opts);
    }
    if (mode === 'fullpage') {
      const shot = await captureWithDebugger(tab.id, (m) => fullPageClip(m));
      return await finish(tab, 'fullpage', shot.dataUrl, { ...opts, extra: shot.truncated ? ' (cut at 16,000 px tall)' : '' });
    }
    if (mode === 'record' || mode === 'region' || mode === 'element') {
      const session = newQueueId();
      const recordSeconds = mode === 'record' ? (await settings()).recordSeconds : 0;
      await chrome.storage.session.set({ [`pick:${tab.id}`]: { session, mode, captureType: mode, recordSeconds, ...opts } });
      await injectPicker(tab.id);
      await callPicker(tab.id, mode === 'element' ? 'pickElement' : 'selectArea', session, recordSeconds);
      return { ok: true, started: true };
    }
    return { ok: false, error: `Unknown capture mode "${mode}".` };
  } catch (err) {
    const error = plainError(err);
    await toast(tab.id, error, 'error');
    return { ok: false, error };
  }
}

/** The user finished dragging or clicking in the page. */
async function onPicked(msg, tab) {
  const key = `pick:${tab.id}`;
  const { [key]: pending } = await chrome.storage.session.get(key);
  if (!pending || pending.mode === 'record' || pending.session !== msg.session) return;
  await chrome.storage.session.remove(key);
  const opts = { collection: pending.collection, note: pending.note };
  await hideOwnUi(tab.id);
  try {
    if (msg.mode === 'region') {
      const shot = await captureVisible(tab.windowId);
      return await finish(tab, 'region', await cropDataUrl(shot, msg.rect, msg.viewport, msg.dpr), opts);
    }
    const plan = elementPlan(msg.rect, msg.viewport, msg.scroll, msg.doc);
    if (!plan) throw new Error('That element has no visible size.');
    if (plan.method === 'crop') {
      const shot = await captureVisible(tab.windowId);
      return await finish(tab, pending.captureType, await cropDataUrl(shot, plan.rect, msg.viewport, msg.dpr), opts);
    }
    // Taller (or wider) than the screen: full-page method with a clip. Measure again once the debugger is attached,
    // because its info bar can change the page layout.
    const shot = await captureWithDebugger(tab.id, async () => {
      let m = null;
      try { m = await callPicker(tab.id, 'measureLast'); } catch { /* fall back to the first measurement */ }
      if (!m) return { clip: plan.clip, truncated: plan.truncated };
      return clampClip({ x: m.rect.x + m.scroll.x, y: m.rect.y + m.scroll.y, width: m.rect.width, height: m.rect.height }, m.doc);
    });
    return await finish(tab, pending.captureType, shot.dataUrl, { ...opts, extra: shot.truncated ? ' (cut at 16,000 px tall)' : '' });
  } catch (err) {
    const error = plainError(err);
    await toast(tab.id, error, 'error');
    return { ok: false, error };
  }
}

/** Only still images can fall back to a screenshot if the download fails. */
async function saveMedia(srcUrl, tab, video) {
  const opts = { collection: (await settings()).lastCollection, note: '' };
  let still = /\.(?:jpe?g|png|webp|avif|bmp|svg|ico)$/i.test(srcUrl?.split(/[?#]/)[0]);
  try {
    if (video && !/^https?:/i.test(srcUrl)) throw new Error('No direct video URL.');
    const res = await fetch(srcUrl, { credentials: 'include' });
    if (res.headers.get('content-type')?.startsWith('image/gif')) still = false;
    let blob = await readMedia(res, video);
    if (blob.type === 'image/gif') still = false;
    if (video) return await finish(tab, 'video', await blobToDataUrl(blob), opts);
    if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(blob.type)) {
      // SVG, BMP, ICO...: redraw as PNG (createImageBitmap rejects formats it cannot decode, e.g. SVG).
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      blob = await canvas.convertToBlob({ type: 'image/png' });
    }
    return await finish(tab, 'image', await blobToDataUrl(blob), opts);
  } catch (err) {
    if (video || err instanceof RangeError || !still) {
      const error = err instanceof RangeError ? err.message : video
        ? 'Could not save this video. Try a direct MP4 or WebM file.'
        : 'Could not download the original. Drop the file into Moodbook or use Select area for a still.';
      await toast(tab.id, error, 'error');
      return { ok: false, error };
    }
  }
  const reason = blockedReason(tab.url, 'image-box');
  if (reason) { await toast(tab.id, reason, 'error'); return { ok: false, error: reason }; }
  try {
    const session = newQueueId();
    await chrome.storage.session.set({ [`pick:${tab.id}`]: { session, mode: 'element', captureType: 'image', ...opts } });
    await injectPicker(tab.id);
    const found = await callPicker(tab.id, 'measureImage', session, srcUrl);
    if (!found?.ok) throw new Error('Could not download that image or find it on the page.');
    return { ok: true, started: true };
  } catch (err) {
    const error = plainError(err);
    await toast(tab.id, error, 'error');
    return { ok: false, error };
  }
}

// ---- menus, shortcuts, messages ----------------------------------------------
function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'tv-image', title: 'Save image or GIF to Moodbook', contexts: ['image'] });
    chrome.contextMenus.create({ id: 'tv-video', title: 'Save video to Moodbook', contexts: ['video'] });
    chrome.contextMenus.create({ id: 'tv-visible', title: 'Save visible area to Moodbook', contexts: ['page', 'frame', 'selection', 'link'] });
    chrome.contextMenus.create({ id: 'tv-record', title: 'Record area… (Moodbook)', contexts: ['page', 'frame', 'selection', 'link', 'image', 'video'] });
    chrome.contextMenus.create({ id: 'tv-region', title: 'Select area… (Moodbook)', contexts: ['page', 'frame', 'selection', 'link'] });
  });
}

chrome.runtime.onInstalled.addListener(() => { createMenus(); refreshQueueState().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { refreshQueueState().catch(() => {}); flushQueue().catch(() => {}); });

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'tv-image' || info.menuItemId === 'tv-video') saveMedia(info.srcUrl, tab, info.menuItemId === 'tv-video');
  else if (info.menuItemId === 'tv-visible') startCapture('visible', tab);
  else if (info.menuItemId === 'tv-record') startCapture('record', tab);
  else if (info.menuItemId === 'tv-region') startCapture('region', tab);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  const mode = { 'record-area': 'record', 'capture-region': 'region', 'capture-visible': 'visible', 'capture-element': 'element' }[command];
  if (!mode) return;
  const t = tab?.id ? tab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (t) startCapture(mode, t);
});

chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === RETRY_ALARM) flushQueue().catch(() => {}); });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const reply = (p) => { p.then(sendResponse, (err) => sendResponse({ ok: false, error: plainError(err) })); return true; };
  switch (msg?.type) {
    case 'recording-started':
      if (sender.url === chrome.runtime.getURL('recorder.html')) {
        try { recording?.postMessage({ type: 'recording', seconds: msg.seconds }); }
        catch { /* The user cancelled as the stream started. */ }
      }
      return false;
    case 'tv-picked': if (sender.tab) onPicked(msg, sender.tab); return false;
    case 'tv-cancelled': if (sender.tab) chrome.storage.session.remove(`pick:${sender.tab.id}`); return false;
    case 'capture': return reply((async () => {
      const tab = msg.tabId ? await chrome.tabs.get(msg.tabId).catch(() => null) : null;
      if (!tab) return { ok: false, error: 'No tab to capture.' };
      await chrome.storage.local.set({ lastCollection: msg.collection || '' });
      return startCapture(msg.mode, tab, { collection: msg.collection || '', note: msg.note });
    })());
    case 'queue-status': return reply(queueIndex().then((index) => ({
      waiting: index.length, stuck: index.filter((e) => e.stuck).length, lastError: index.at(-1)?.lastError || '',
    })));
    case 'retry-now': return reply(flushQueue({ includeStuck: true }));
    case 'discard-stuck': return reply(discardStuck());
    case 'check': return reply(vault('/api/extension/check', { method: 'POST' }));
    case 'stats': return reply(vault('/api/stats'));
    default: return false;
  }
});

// A port ties the recording to the selecting document. Navigating away or
// cancelling disconnects it, so no clip from the next page can be saved.
let recording = null;
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'record-area' || !port.sender.tab || port.sender.frameId !== 0) return;
  const tab = port.sender.tab;
  let cancelled = false;
  let timeout, keepAlive;
  const cancel = () => {
    cancelled = true;
    if (recording === port) chrome.offscreen.closeDocument().catch(() => {});
  };
  // Chromium can keep document.hidden false while a tab is captured.
  const switched = ({ windowId, tabId }) => {
    if (windowId === tab.windowId && tabId !== tab.id) cancel();
  };
  port.onDisconnect.addListener(cancel);
  port.onMessage.addListener(async (msg) => {
    if (msg.type === 'stop' && recording === port) {
      await chrome.runtime.sendMessage({ type: 'stop-recording' }).catch(() => {});
      return;
    }
    if (msg.type !== 'start') return;
    if (recording) {
      port.disconnect();
      await toast(tab.id, 'Finish the other recording first.', 'error');
      return;
    }
    recording = port;
    chrome.tabs.onActivated.addListener(switched);
    try {
      const key = `pick:${tab.id}`;
      const { [key]: pending } = await chrome.storage.session.get(key);
      if (pending?.mode !== 'record' || pending.session !== msg.session) throw new Error('Select the area again.');
      await chrome.storage.session.remove(key);
      if (!(await chrome.tabs.get(tab.id)).active) return;
      const seconds = normalizeRecordSeconds(pending.recordSeconds) ?? (await settings()).recordSeconds;
      if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
      if (cancelled) return;
      await chrome.offscreen.createDocument({
        url: 'recorder.html', reasons: ['USER_MEDIA'], justification: 'Record only the selected area of the current tab as silent WebM.',
      });
      if (cancelled) return;
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      if (cancelled) return;
      // Keep the MV3 service worker alive while recording longer than Chrome's 30s idle limit.
      keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
      // A stalled capture must not hold the tab stream or block future recordings.
      timeout = setTimeout(() => chrome.offscreen.closeDocument().catch(() => {}), (seconds + 10) * 1000);
      const result = await chrome.runtime.sendMessage({
        type: 'record-tab', streamId, rect: msg.rect, viewport: msg.viewport, dpr: msg.dpr, seconds,
      }).catch(() => null);
      clearTimeout(timeout);
      clearInterval(keepAlive);
      if (result?.error) throw new Error(result.error);
      if (!result?.image) throw new Error('Recording stopped before a clip was ready.');
      if (!cancelled) {
        port.postMessage({ type: 'saving' });
        await finish(tab, 'record', result.image, pending);
      }
    } catch (err) {
      if (!cancelled) await toast(tab.id, plainError(err), 'error');
    } finally {
      chrome.tabs.onActivated.removeListener(switched);
      clearTimeout(timeout);
      clearInterval(keepAlive);
      await chrome.offscreen.closeDocument().catch(() => {});
      recording = null;
      port.disconnect();
    }
  });
});
