import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

// Settings come from MOODBOOK_* environment variables.
const env = (name) => process.env[`MOODBOOK_${name}`];

export const VAULT_DIR = path.resolve(env('DIR') || path.join(os.homedir(), 'Moodbook'));
export const PORT = Number(env('PORT') || 4610);
export const HOST = env('HOST') || '127.0.0.1';
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const CONFIG_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'moodbook');

/** True when an executable called `name` is on the PATH. */
export function commandExists(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try { fs.accessSync(path.join(dir, name), fs.constants.X_OK); return true; } catch { /* keep looking */ }
  }
  return false;
}

// ---- AI descriptions --------------------------------------------------------
// Written by a coding agent you already have: Claude Code (`claude`) or Codex (`codex`).
// The choice is per machine (settings.json in CONFIG_DIR, editable from the web app or `moodbook ai`);
// MOODBOOK_DESCRIBE and MOODBOOK_DESCRIBE_MODEL override it. Without either agent, Moodbook works the same,
// just without descriptions.

// Describing a screenshot is a small job: the defaults are a cheap model that reads images well, at low effort,
// not whatever (possibly expensive) model the agent itself is set to use.
export const ENGINES = {
  claude: { label: 'Claude Code', command: 'claude', defaultModel: 'claude-haiku-5-5', defaultEffort: 'low' },
  codex: { label: 'Codex', command: 'codex', defaultModel: 'gpt-6.1-terra', defaultEffort: 'low' },
};
export const DESCRIBE_CHOICES = ['auto', 'claude', 'codex', 'off'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');

export function readSettings() {
  try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) || {}; } catch { return {}; }
}

export function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2) + '\n');
  return next;
}

/** Which agent writes descriptions right now: { choice, engine, model, effort, reason, installed, fromEnv }. engine is null when off. */
export function describeSetup({ settings = readSettings(), exists = commandExists } = {}) {
  const fromEnv = Boolean(env('DESCRIBE'));
  const raw = String(env('DESCRIBE') || settings.describe || 'auto').toLowerCase();
  const choice = raw === 'on' ? 'auto' : DESCRIBE_CHOICES.includes(raw) ? raw : 'auto';
  const installed = Object.fromEntries(Object.entries(ENGINES).map(([k, e]) => [k, exists(e.command)]));
  let engine = null; let reason = '';
  if (choice === 'off') reason = 'AI descriptions are turned off.';
  else if (choice === 'auto') {
    engine = installed.claude ? 'claude' : installed.codex ? 'codex' : null;
    if (!engine) reason = 'AI descriptions are off: neither Claude Code (`claude`) nor Codex (`codex`) is installed.';
  } else if (installed[choice]) engine = choice;
  else reason = `AI descriptions are off: ${ENGINES[choice].label} (\`${ENGINES[choice].command}\`) is not installed.`;
  const model = engine ? String(env('DESCRIBE_MODEL') || settings.describeModel || ENGINES[engine].defaultModel) : '';
  const wanted = String(env('DESCRIBE_EFFORT') || settings.describeEffort || '').toLowerCase();
  const effort = engine ? (EFFORTS.includes(wanted) ? wanted : ENGINES[engine].defaultEffort) : '';
  return { choice, engine, model, effort, reason, installed, fromEnv };
}

/** The `ai` field a new reference starts with. */
export const newAi = () => ({ status: describeSetup().engine ? 'pending' : 'off' });

// Images are stored as WebP, at most this wide (tall full-page captures keep their height up to the WebP limit).
export const MAX_WIDTH = 2400;
export const MAX_HEIGHT = 16000;
export const THUMB_WIDTH = 800;
export const THUMB_MAX_HEIGHT = 1100;

/** Token the browser extension must send. Created on first use, kept outside the synced library. */
export function extensionToken() {
  const file = path.join(CONFIG_DIR, 'extension-token');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const token = crypto.randomBytes(24).toString('base64url');
    fs.writeFileSync(file, token + '\n', { mode: 0o600 });
    return token;
  }
}
