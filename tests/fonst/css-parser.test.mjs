import test from 'node:test';
import assert from 'node:assert/strict';

import { filterLocalFontSources, splitCssList } from '../../src/core/fonts/css-parser.ts';

test('splits CSS lists at top-level commas only', () => {
  assert.deepEqual(
    splitCssList('Arial, "Example, Font", serif'),
    ['Arial', '"Example, Font"', 'serif']
  );
});

test('preserves commas inside nested CSS functions', () => {
  assert.deepEqual(
    splitCssList('var(--font, Arial), url(data:font/woff2;base64,AAAA), serif'),
    ['var(--font, Arial)', 'url(data:font/woff2;base64,AAAA)', 'serif']
  );
});

test('preserves escaped quotes and commas in strings', () => {
  assert.deepEqual(
    splitCssList(String.raw`A\,B, local("C,D")`),
    [String.raw`A\,B`, 'local("C,D")']
  );
});

test('keeps a single item without manufacturing empty entries', () => {
  assert.deepEqual(splitCssList('local("A,B")'), ['local("A,B")']);
});

test('ignores commas and parentheses inside CSS comments', () => {
  assert.deepEqual(
    splitCssList('local("Blocked") /* comment, ) */, url(font.woff2), serif'),
    ['local("Blocked")', 'url(font.woff2)', 'serif']
  );
});

test('preserves comment-like text inside quoted strings', () => {
  assert.deepEqual(
    splitCssList('local("Font/*Name*/"), serif'),
    ['local("Font/*Name*/")', 'serif']
  );
});


test('preserves allowlisted local() font sources', () => {
  assert.equal(
    filterLocalFontSources('local("Allowed Font")', new Set(['allowed font'])),
    'local("Allowed Font")'
  );
});

test('blocks disallowed local() font sources', () => {
  assert.equal(
    filterLocalFontSources('local("Blocked Font")', new Set(['allowed font'])),
    'local("")'
  );
});

test('handles leading whitespace and case-insensitive LOCAL()', () => {
  const allowSet = new Set(['allowed font']);
  assert.equal(filterLocalFontSources('   local("Blocked Font")', allowSet), 'local("")');
  assert.equal(filterLocalFontSources('LOCAL("Blocked Font")', allowSet), 'local("")');
});

test('removes comments around and inside local() syntax', () => {
  assert.equal(
    filterLocalFontSources('/* leading */ LOCAL/**/("Blocked Font") /* trailing */', new Set()),
    'local("")'
  );
});

test('preserves URL sources while removing blocked local() sources', () => {
  assert.equal(
    filterLocalFontSources('url("font.woff2"), local("Blocked Font")', new Set()),
    'url("font.woff2")'
  );
});
