import {
  DEFAULT_SERVER, DEFAULT_RECORD_SECONDS, MIN_RECORD_SECONDS, MAX_RECORD_SECONDS,
  normalizeServerUrl, normalizeRecordSeconds,
} from './lib.js';

const $ = (id) => document.getElementById(id);
const result = $('result');
const say = (kind, text) => { result.className = kind; result.textContent = text; };

async function load() {
  const s = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER, token: '', recordSeconds: DEFAULT_RECORD_SECONDS });
  $('server').value = s.serverUrl;
  $('token').value = s.token;
  $('record-seconds').value = normalizeRecordSeconds(s.recordSeconds) ?? DEFAULT_RECORD_SECONDS;
}

async function save() {
  const serverUrl = normalizeServerUrl($('server').value);
  if (!serverUrl) { say('err', 'That server address does not look right. Example: http://127.0.0.1:4610'); return false; }
  const recordSeconds = normalizeRecordSeconds($('record-seconds').value);
  if (recordSeconds === null) {
    say('err', `Recording length must be a whole number between ${MIN_RECORD_SECONDS} and ${MAX_RECORD_SECONDS} seconds.`);
    return false;
  }
  $('server').value = serverUrl;
  $('record-seconds').value = recordSeconds;
  await chrome.storage.local.set({ serverUrl, token: $('token').value.trim(), recordSeconds });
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
