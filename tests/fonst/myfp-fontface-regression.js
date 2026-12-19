/*
 * my-fingerprint — FontFace regression test
 * Scope: src/core/fonts/font-face.ts only
 * Run in the page DevTools console (not the extension background/devtools page).
 *
 * Required test configuration:
 *   font protection enabled
 *   allowlist: includes the fixture's allowedFont (must be non-empty)
 *   supported: includes both fixture fonts
 *   fixture's blockedFont must NOT be in allowlist
 *
 * Before running:
 *   1. Apply the configuration and reload the test page.
 *   2. Confirm the extension's font hook is active (coreHooked === true).
 *   3. Run myfp-font-environment-setup.js on this origin first, with font protection disabled.
 *
 * FontFace.load() only triggers URL-backed font loading; it cannot verify local()
 * source filtering. Local-source parsing/filtering is covered by css-parser.test.mjs.
 * This browser script checks URL/Data URL loading compatibility only.
 */
(async () => {
  'use strict';

  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const ALLOWED_FONT = fontFixture.allowedFont;
  const BLOCKED_FONT = fontFixture.blockedFont;
  const PREFIX = `__myfp_ff_${Date.now()}_`;
  const emptyWoff2Base64 = "d09GMgABAAAAAAHIAAoAAAAABMgAAAF+AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgjoKKD4LBAABNgIkAwQEIAWDLQckGyYEyJ4D7uwQQ3N4OR5Z/PGykGuzrywentba+zO7i5hUmqYrAa80ukkJJqFeDogm8lq16e084xHyQPVmeRwWBa6ldRerIkxchEkypz4kSxb69DdfG+djAr3zQFMcCzsPpA0453kCCS2u8+wv/kIfEP/ubBxLY3mlJZaWl5LjdUERJ7hWkl4SXPF6fFmKNpIqYy568aztyYm+dUioGeLH/RGQRxFmARkZkwCWCYFJilEkSVDX/g8IiIq7LUBCQivaAQVIRdFRdhU79Mj2+WZv80ezAALB323v1vhv7SjA6+XL4ZqOYjE10SqB4JBmnChQcwIAANHFgWpIz9/a6VGA0I4ASaVdgGyCCqDQbgFAaVoKoNJukxBFmzBorCDptA+yVW9QGPQBpYafXRmM/ALk+5P/XxmtROUSh17AFQ8jRblUkaY1T5vGCysmHNLi7ORhNtl6COam856OWg2TfoiFPAFWYXN6u92b3dxtnZ3SnBqvtwwvvd0EdYPCizhEBAAA";
  const dataUrl = `data:font/woff2;base64,${emptyWoff2Base64}`;

  const cases = [
    {
      id: 'FF1',
      name: 'valid Data URL remains loadable with a local() source in the list',
      source: `url("${dataUrl}"), local("${BLOCKED_FONT}")`,
      expected: 'loaded',
      reason: 'A URL-backed source must remain usable in a mixed source list.'
    },
    {
      id: 'FF2',
      name: 'valid Data URL only',
      source: `url("${dataUrl}")`,
      expected: 'loaded',
      reason: 'A non-local embedded font source must remain usable.'
    }
  ];

  const waitForLoad = async (face, timeoutMs = 8000) => {
    let timer;
    try {
      await Promise.race([
        face.load(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs} ms`)), timeoutMs);
        })
      ]);
      return { outcome: 'loaded', status: face.status, error: null };
    } catch (error) {
      return {
        outcome: 'error',
        status: face.status,
        error: String(error?.message || error)
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const results = [];
  for (const test of cases) {
    let face;
    try {
      face = new FontFace(`${PREFIX}${test.id}`, test.source);
      const result = await waitForLoad(face);
      const pass = result.outcome === test.expected;
      results.push({
        id: test.id,
        name: test.name,
        expected: test.expected,
        actual: result.outcome,
        faceStatus: result.status,
        pass,
        error: result.error,
        reason: test.reason
      });
    } catch (error) {
      results.push({
        id: test.id,
        name: test.name,
        expected: test.expected,
        actual: 'constructor-error',
        faceStatus: face?.status ?? null,
        pass: false,
        error: String(error?.message || error),
        reason: test.reason
      });
    }
  }

  const summary = {
    suite: 'FontFace',
    scope: 'font-face.ts',
    total: results.length,
    passed: results.filter(x => x.pass).length,
    failed: results.filter(x => !x.pass).length
  };

  console.group('[my-fingerprint] FontFace regression');
  console.table(results.map(({ id, name, expected, actual, faceStatus, pass, error }) => ({
    id, name, expected, actual, faceStatus, result: pass ? 'PASS' : 'FAIL', error
  })));
  console.log('Summary:', summary);
  console.log('Detailed results:', results);
  console.groupEnd();

  return { summary, results };
})();
