import assert from 'node:assert/strict';
import { test } from 'node:test';
import { periodsOf } from '../src/core/periods.js';

test('combines capture times into a limited number of periods', () => {
  const day = 86_400;
  assert.deepEqual(periodsOf([10 * day, 11 * day, 0, NaN, 50 * day]), [
    { start: 9 * day, end: 12 * day }, { start: 49 * day, end: 51 * day },
  ]);
  const many = periodsOf(Array.from({ length: 200 }, (_, i) => (i + 1) * 10 * day));
  assert.equal(many.length, 60);
  assert.deepEqual([many[0].start, many.at(-1).end], [9 * day, 2001 * day]);
});
