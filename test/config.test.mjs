import test from 'node:test';
import assert from 'node:assert/strict';
import { commandExists, newAi, DESCRIBE_ENABLED } from '../src/config.mjs';

test('commandExists finds commands on the PATH and only those', () => {
  assert.equal(commandExists('node'), true);
  assert.equal(commandExists('surely-not-a-real-command-4610'), false);
});

test('new references wait for a description only when AI descriptions can run', () => {
  assert.deepEqual(newAi(), { status: DESCRIBE_ENABLED ? 'pending' : 'off' });
});
