import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProgressThrottle } from '../src/main/progress-throttle.js';

const progress = (step, done) => ({ type: 'progress', step, done, total: 9 });

test('skips progress that follows too quickly, but always sends the newest', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  const throttle = new ProgressThrottle((event) => sent.push(event));
  [1, 2, 3].forEach((done) => throttle.report(progress('uploading', done)));
  assert.deepEqual(sent.map(({ done }) => done), [1]);
  context.mock.timers.tick(100);
  assert.deepEqual(sent.map(({ done }) => done), [1, 3]);
  context.mock.timers.tick(1000);
  assert.equal(sent.length, 2);
});

test('sends a new step and other events immediately and in order', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  const throttle = new ProgressThrottle((event) => sent.push(event));
  throttle.report(progress('comparing', 1));
  throttle.report(progress('comparing', 2));
  throttle.report(progress('uploading', 0));
  throttle.report(progress('uploading', 1));
  throttle.report({ type: 'album-result' });
  assert.deepEqual(sent.map(({ type, step, done }) => step ? `${step} ${done}` : type),
    ['comparing 1', 'uploading 0', 'uploading 1', 'album-result']);
});
