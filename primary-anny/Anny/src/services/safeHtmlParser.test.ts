import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSafeHtml, MAX_UNTRUSTED_HTML_BYTES } from './safeHtmlParser.ts';

test('safe HTML parser accepts bounded valid HTML', () => {
  const $ = loadSafeHtml('<html><head><title>Akinwumi</title></head><body><main><p>Hello 😀</p></main></body></html>');
  assert.equal($('title').text(), 'Akinwumi');
  assert.equal($('main').text(), 'Hello 😀');
});

test('safe HTML parser rejects oversized remote HTML before parsing', () => {
  const oversized = '<main>' + 'x'.repeat(MAX_UNTRUSTED_HTML_BYTES) + '</main>';
  assert.throws(() => loadSafeHtml(oversized), /1 MB parsing limit/i);
});

test('safe HTML parser rejects unpaired and consecutive low surrogates', () => {
  assert.throws(() => loadSafeHtml('<p>\uDC00</p>'), /invalid Unicode surrogate/i);
  assert.throws(() => loadSafeHtml('<p>\uDC00\uDC00</p>'), /invalid Unicode surrogate/i);
});

test('safe HTML parser accepts valid UTF-16 surrogate pairs', () => {
  const $ = loadSafeHtml('<p>😀</p>');
  assert.equal($('p').text(), '😀');
});
