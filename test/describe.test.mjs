import test from 'node:test';
import assert from 'node:assert/strict';
import { toAi } from '../src/describe.mjs';

test('replies are normalised the same whichever agent wrote them', () => {
  const cols = [{ slug: 'bold-type', name: 'Bold type' }];
  const ai = toAi({
    title: 'Loud Studio – home', description: 'Big type.', pageType: 'hero',
    palette: ['yellow #ffe500', 'black #000'], typography: 'condensed', layout: 'full-bleed', mood: ['loud', 'playful'],
    tags: ['Yellow', ' Brutalist ', ''], suggestedCollection: 'bold type',
  }, cols, { engine: 'codex', model: '' });
  assert.equal(ai.status, 'done');
  assert.equal(ai.engine, 'codex');
  assert.equal(ai.model, 'default');
  assert.equal(ai.palette, 'yellow #ffe500, black #000');
  assert.equal(ai.mood, 'loud, playful');
  assert.deepEqual(ai.tags, ['yellow', 'brutalist']);
  assert.equal(ai.suggestedCollection, 'bold-type');
});
