import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newer } from '../mac/updates.ts';

test('only a later version counts as an update', () => {
  for (const [there, here] of [['0.1.1', '0.1.0'], ['0.10.0', '0.9.9'], ['1.0.0', '0.99.99'], ['v0.2.0', '0.1.0']]) assert.equal(newer(there, here), true, `${there} after ${here}`);
  for (const there of ['0.1.0', '0.0.9', '0.2.0-trial', '', undefined, { a: 1 }, 'https://example.com']) assert.equal(newer(there, '0.1.0'), false, String(there));
});
