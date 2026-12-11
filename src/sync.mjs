// Keeps the library folder in a git repository. After changes settle, it commits; when the repository has a
// remote (a private GitHub repo), it also pulls the other machine's additions and pushes yours.
// No remote set = local history only.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { VAULT_DIR } from './config.mjs';

const run = promisify(execFile);
const git = (...args) => run('git', args, { cwd: VAULT_DIR, maxBuffer: 20 * 1024 * 1024 });

const COMMIT_DELAY_MS = 20_000;
const PULL_EVERY_MS = 10 * 60_000;

let timer = null;
let busy = false;
let again = false;
let afterPull = () => {};
export const status = { enabled: false, remote: '', lastSync: null, lastError: '' };

export async function initSync(onPulled) {
  afterPull = onPulled || afterPull;
  try {
    if (!fs.existsSync(path.join(VAULT_DIR, '.git'))) {
      await git('init', '-q', '-b', 'main');
      await git('add', '-A');
      await git('-c', 'user.name=Moodbook', '-c', `user.email=moodbook@${os.hostname()}`, 'commit', '-qm', 'Start Moodbook', '--allow-empty');
    }
    status.enabled = true;
    status.remote = await remote();
    if (status.remote) { await syncNow(); setInterval(() => syncNow().catch(() => {}), PULL_EVERY_MS).unref(); }
  } catch (err) {
    status.lastError = err.message;
  }
}

async function remote() {
  try { return (await git('remote', 'get-url', 'origin')).stdout.trim(); } catch { return ''; }
}

/** Call after any change; commits (and syncs) once things go quiet for a few seconds. */
export function changed() {
  if (!status.enabled) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow().catch(() => {}), COMMIT_DELAY_MS);
}

export async function syncNow() {
  if (!status.enabled) return status;
  if (busy) { again = true; return status; }
  busy = true;
  try {
    await git('add', '-A');
    const { stdout } = await git('status', '--porcelain');
    if (stdout.trim()) {
      const n = stdout.trim().split('\n').length;
      await git('-c', 'user.name=Moodbook', '-c', `user.email=moodbook@${os.hostname()}`, 'commit', '-qm', `Update ${n} file${n === 1 ? '' : 's'} on ${os.hostname()}`);
    }
    status.remote = await remote();
    if (status.remote) {
      const before = (await git('rev-parse', 'HEAD')).stdout.trim();
      await git('pull', '-q', '--rebase', '--autostash', 'origin', 'main');
      const after = (await git('rev-parse', 'HEAD')).stdout.trim();
      await git('push', '-q', 'origin', 'HEAD:main');
      if (before !== after) afterPull();
    }
    status.lastSync = new Date().toISOString();
    status.lastError = '';
  } catch (err) {
    status.lastError = String(err.stderr || err.message).trim().slice(0, 400);
    try { await git('rebase', '--abort'); } catch { /* not rebasing */ }
  } finally {
    busy = false;
    if (again) { again = false; changed(); }
  }
  return status;
}
