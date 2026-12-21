import assert from 'node:assert/strict';
import { test } from 'node:test';
import { constrain, scaleAt, swipe } from './gestures.ts';

const fit = { scale: 1, x: 0, y: 0 };
const stage = { width: 800, height: 600 };

test('zoom keeps the point under the cursor fixed and follows a moving pinch center', () => {
  const start = { x: 70, y: -30 };
  const twice = scaleAt(fit, 2, start);
  assert.deepEqual(twice, { scale: 2, x: -70, y: 30 });
  assert.deepEqual(scaleAt(twice, 1, start), fit);
  assert.deepEqual(scaleAt(twice, 3, start, { x: 80, y: -32 }), { scale: 3, x: -130, y: 58 });
});

test('panning stops at photo edges and keeps short dimensions centered', () => {
  const photo = { width: 300, height: 600 };
  assert.deepEqual(constrain({ scale: 2, x: 70, y: -880 }, photo, stage), { scale: 2, x: 0, y: -300 });
  assert.deepEqual(constrain({ scale: 1, x: 70, y: 30 }, photo, stage), fit);
  assert.deepEqual(constrain({ scale: 3, x: 90, y: 750 }, photo, stage), { scale: 3, x: 50, y: 600 });
});

test('horizontal swipes navigate, vertical drags dismiss and short movements snap back', () => {
  assert.equal(swipe(-120, 20), 'next');
  assert.equal(swipe(110, -20), 'previous');
  assert.equal(swipe(10, 130), 'close');
  assert.equal(swipe(2, -95), 'close');
  assert.equal(swipe(16, 6), undefined);
});
