import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileText, progressFraction, progressText } from '../src/renderer/progress-texts.js';

test('counts the part of the current file that is done', () => {
  const file = { name: 'film.mp4', done: 1_500_000, size: 3_000_000 };
  const event = { step: 'uploading', done: 1, total: 2, file };
  assert.equal(progressFraction(event), 0.75);
  assert.equal(progressText(event), 'Foto\'s kopiëren naar Immich: 2 van 2');
  assert.equal(fileText(event), 'Wordt gekopieerd: film.mp4, 1,5 van 3 MB');
});

test('shows no percentage when the progress is unknown', () => {
  assert.equal(progressFraction({ step: 'connecting', done: 0, total: null }), null);
  assert.equal(progressFraction({ step: 'loading', done: 0, total: 1 }), null);
  assert.equal(progressText({ step: 'reading', done: 0, total: null }), 'Lezen uit Synology');
  assert.equal(progressText({ step: 'reading', found: 1200 }), 'Lezen uit Synology: 1.200 bestanden gevonden');
});

test('never exceeds the total', () => {
  const event = { step: 'uploading', done: 2, total: 2, file: { name: 'a', done: 9, size: 3 } };
  assert.equal(progressFraction(event), 1);
  assert.equal(progressText(event), 'Foto\'s kopiëren naar Immich: 2 van 2');
});
