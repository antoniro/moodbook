import test from 'node:test';
import assert from 'node:assert/strict';
import { commandExists, describeSetup } from '../src/config.mjs';

test('commandExists finds commands on the PATH and only those', () => {
  assert.equal(commandExists('node'), true);
  assert.equal(commandExists('surely-not-a-real-command-4610'), false);
});

const only = (...cmds) => (c) => cmds.includes(c);

test('automatic choice prefers Claude Code, then Codex, then nothing', () => {
  assert.equal(describeSetup({ settings: {}, exists: only('claude', 'codex') }).engine, 'claude');
  assert.equal(describeSetup({ settings: {}, exists: only('codex') }).engine, 'codex');
  const none = describeSetup({ settings: {}, exists: only() });
  assert.equal(none.engine, null);
  assert.match(none.reason, /neither/);
});

test('an explicit choice is used only when that agent is installed', () => {
  assert.equal(describeSetup({ settings: { describe: 'codex' }, exists: only('claude', 'codex') }).engine, 'codex');
  const missing = describeSetup({ settings: { describe: 'codex' }, exists: only('claude') });
  assert.equal(missing.engine, null);
  assert.match(missing.reason, /Codex/);
  assert.equal(describeSetup({ settings: { describe: 'off' }, exists: only('claude') }).engine, null);
});

test('model: your choice, else a low-cost default for that agent', () => {
  assert.equal(describeSetup({ settings: {}, exists: only('claude') }).model, 'claude-haiku-5-5');
  assert.equal(describeSetup({ settings: { describe: 'codex' }, exists: only('codex') }).model, 'gpt-6.1-terra');
  assert.equal(describeSetup({ settings: { describe: 'codex', describeModel: 'gpt-5.5' }, exists: only('codex') }).model, 'gpt-5.5');
});

test('effort: your choice if valid, else low', () => {
  assert.equal(describeSetup({ settings: {}, exists: only('claude') }).effort, 'low');
  assert.equal(describeSetup({ settings: { describeEffort: 'high' }, exists: only('claude') }).effort, 'high');
  assert.equal(describeSetup({ settings: { describeEffort: 'bogus' }, exists: only('codex') }).effort, 'low');
  assert.equal(describeSetup({ settings: { describe: 'off', describeEffort: 'high' }, exists: only('claude') }).effort, '');
});
