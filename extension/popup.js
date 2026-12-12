import { DEFAULT_SERVER, DEFAULT_RECORD_SECONDS, normalizeServerUrl, normalizeRecordSeconds, blockedReason } from './lib.js';

const $ = (id) => document.getElementById(id);
const status = $('status');
const send = (msg) => chrome.runtime.sendMessage(msg);
let server = DEFAULT_SERVER;
let tab = null;

function openTab(url) { chrome.tabs.create({ url }); window.close(); }

/** Status line. `parts` is a list of strings and {text, onClick} links. */
function say(kind, ...parts) {
  status.className = kind;
  status.textContent = '';
  parts.forEach((p, i) => {
    if (i) status.append(' · ');
    if (typeof p === 'string') { status.append(p); return; }
    const a = document.createElement('a');
    a.textContent = p.text;
    a.addEventListener('click', p.onClick);
    status.append(a);
  });
}

const optionsLink = { text: 'Open options', onClick: () => { chrome.runtime.openOptionsPage(); window.close(); } };

function showResult(res) {
  if (res?.ok && res.link) say('ok', `Saved ✓${res.extra || ''}`, { text: 'Open in Moodbook', onClick: () => openTab(res.link) });
  else if (res?.ok) say('muted', '');
  else if (res?.queued) say('err', res.error);
  else say('err', res?.error || 'Something went wrong.', ...(/token|reach/i.test(res?.error || '') ? [optionsLink] : []));
}

async function refreshQueue() {
  const q = await send({ type: 'queue-status' });
  $('queue').style.display = q?.waiting ? 'block' : 'none';
  if (!q?.waiting) return;
  $('queue-text').textContent = `${q.waiting} waiting to send`;
  $('queue-error').textContent = q.lastError || '';
  $('discard').style.display = q.stuck ? 'inline-block' : 'none';
}

async function loadCollections(remembered) {
  const res = await send({ type: 'stats' });
  const select = $('collection');
  if (res?.ok) {
    for (const c of res.data.collections || []) {
      const opt = document.createElement('option');
      opt.value = c.slug;
      opt.textContent = `${c.name} (${c.count})`;
      select.append(opt);
    }
  }
  // A remembered collection that was deleted falls back to the Inbox.
  select.value = [...select.options].some((o) => o.value === remembered) ? remembered : '';
  if (res?.ok && select.value !== remembered) chrome.storage.local.set({ lastCollection: select.value });
}

async function capture(mode) {
  const collection = $('collection').value;
  const note = $('note').value;
  document.querySelectorAll('.mode').forEach((b) => { b.disabled = true; });
  say('muted', mode === 'fullpage' ? 'Capturing the whole page…' : 'Capturing…');
  const res = await send({ type: 'capture', mode, tabId: tab?.id, collection, note });
  if (res?.started) { window.close(); return; } // the page takes over (drag a box / click an element)
  document.querySelectorAll('.mode').forEach((b) => { b.disabled = !!b.dataset.blocked; });
  if (res?.ok) $('note').value = '';
  showResult(res);
  refreshQueue();
}

async function init() {
  const s = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER, token: '', lastCollection: '', recordSeconds: DEFAULT_RECORD_SECONDS,
  });
  server = normalizeServerUrl(s.serverUrl) || DEFAULT_SERVER;
  const recordSeconds = normalizeRecordSeconds(s.recordSeconds) ?? DEFAULT_RECORD_SECONDS;
  $('record-meta').textContent = `Drag to start · up to ${recordSeconds}s · No audio · Alt+Shift+M`;
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('open-options').addEventListener('click', optionsLink.onClick);
  $('open-vault').addEventListener('click', () => openTab(server));

  for (const b of document.querySelectorAll('.mode')) {
    const reason = blockedReason(tab?.url, b.dataset.mode);
    if (reason) { b.disabled = true; b.dataset.blocked = '1'; b.title = reason; }
    b.addEventListener('click', () => capture(b.dataset.mode));
  }
  const blocked = blockedReason(tab?.url, 'visible');
  if (blocked) say('err', blocked);

  $('collection').addEventListener('change', (e) => chrome.storage.local.set({ lastCollection: e.target.value }));
  $('retry').addEventListener('click', async () => {
    $('retry').disabled = true;
    const r = await send({ type: 'retry-now' });
    $('retry').disabled = false;
    if (r?.sent) say('ok', `Sent ${r.sent} waiting capture${r.sent > 1 ? 's' : ''} ✓`);
    else if (r?.error) say('err', r.error);
    refreshQueue();
  });
  $('discard').addEventListener('click', async () => { await send({ type: 'discard-stuck' }); refreshQueue(); });

  refreshQueue();
  if (!s.token) {
    say('err', 'Paste your Moodbook token first.', optionsLink);
    loadCollections(s.lastCollection);
    return;
  }
  const [check] = await Promise.all([send({ type: 'check' }), loadCollections(s.lastCollection)]);
  if (!check?.ok) { say('err', check?.error || 'Cannot reach Moodbook.', optionsLink); return; }
  if (blocked) return;
  // Result of a capture that finished while the popup was closed (select area / pick element).
  const { lastResult } = await chrome.storage.session.get('lastResult');
  if (lastResult && Date.now() - lastResult.at < 60_000) showResult(lastResult);
}

init();
