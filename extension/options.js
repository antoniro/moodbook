import { DEFAULT_SERVER, normalizeServerUrl } from './lib.js';

const $ = (id) => document.getElementById(id);
const result = $('result');
const say = (kind, text) => { result.className = kind; result.textContent = text; };

async function load() {
  const s = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER, token: '' });
  $('server').value = s.serverUrl;
  $('token').value = s.token;
}

async function save() {
  const serverUrl = normalizeServerUrl($('server').value);
  if (!serverUrl) { say('err', 'That server address does not look right. Example: http://127.0.0.1:4610'); return false; }
  $('server').value = serverUrl;
  await chrome.storage.local.set({ serverUrl, token: $('token').value.trim() });
  return true;
}

$('save').addEventListener('click', async () => { if (await save()) say('ok', 'Saved.'); });
$('test').addEventListener('click', async () => {
  if (!(await save())) return;
  say('muted', 'Testing…');
  const res = await chrome.runtime.sendMessage({ type: 'check' });
  if (res?.ok) {
    say('ok', 'Connected ✓ Moodbook accepted the token.');
    chrome.runtime.sendMessage({ type: 'retry-now' }); // send anything that was waiting
  } else {
    say('err', res?.error || 'Could not reach Moodbook.');
  }
});

load();
