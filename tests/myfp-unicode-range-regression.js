/*
 * my-fingerprint — unicode-range and local() regression
 * Run in the page DevTools console with font spoofing enabled.
 *
 * Preconditions:
 *   - The fixture's blockedFont is installed/supported but NOT in the font allowlist.
 *   - Run myfp-font-environment-setup.js on this origin first, with font protection disabled.
 *   - Reload the page after changing the extension configuration.
 *
 * The tests verify that unicode-range does not bypass local() source filtering.
 */
(async () => {
  'use strict';

  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const BLOCKED_FONT = fontFixture.blockedFont;
  const SECOND_BLOCKED_FONT = '__myfp_blocked_local_candidate__';
  const ALLOWED_FONT = fontFixture.allowedFont;
  const ROBOTO =
    'https://fonts.gstatic.com/s/roboto/v30/KFOmCnqEu92Fr1Mu4mxK.woff2';
  const prefix = `__myfp_unicode_range_${Date.now()}`;
  const styles = [];
  const results = [];

  const normalize = value =>
    String(value || '').replace(/^["']|["']$/g, '').trim().toLowerCase();

  const addStyle = (text) => {
    const style = document.createElement('style');
    style.textContent = text;
    document.head.appendChild(style);
    styles.push(style);
    return style;
  };

  const findFace = (style, family) =>
    Array.from(style.sheet.cssRules).find(rule =>
      rule.type === 5 &&
      normalize(rule.style.getPropertyValue('font-family')) === normalize(family)
    );

  const test = async (name, run) => {
    try {
      const detail = await run();
      results.push({
        name,
        status: detail.pass === true ? 'PASS' : detail.pass === false ? 'FAIL' : 'INFO',
        ...detail,
      });
    } catch (error) {
      results.push({ name, status: 'ERROR', error: String(error?.stack || error) });
    }
  };

  await test('U1 BMP CJK unicode-range removes blocked local and keeps URL', () => {
    const family = `${prefix}_bmp`;
    const style = addStyle(`
      @font-face {
        font-family: "${family}";
        src: local("${BLOCKED_FONT}"), url("${ROBOTO}") format("woff2");
        unicode-range: U+4E00-9FFF;
      }
    `);
    const rule = findFace(style, family);
    const src = rule?.style.getPropertyValue('src') || '';
    const unicodeRange = rule?.style.getPropertyValue('unicode-range') || '';
    return {
      pass: !!rule &&
        !/local\s*\(/i.test(src) &&
        /url\s*\(/i.test(src) &&
        unicodeRange.toUpperCase() === 'U+4E00-9FFF',
      src,
      unicodeRange,
    };
  });

  await test('U2 supplementary-plane unicode-range removes blocked local and keeps URL', () => {
    const family = `${prefix}_supplementary`;
    const style = addStyle(`
      @font-face {
        font-family: "${family}";
        src: local("${BLOCKED_FONT}"), url("${ROBOTO}") format("woff2");
        unicode-range: U+20000-2A6DF;
      }
    `);
    const rule = findFace(style, family);
    const src = rule?.style.getPropertyValue('src') || '';
    const unicodeRange = rule?.style.getPropertyValue('unicode-range') || '';
    return {
      pass: !!rule &&
        !/local\s*\(/i.test(src) &&
        /url\s*\(/i.test(src) &&
        unicodeRange.toUpperCase() === 'U+20000-2A6DF',
      src,
      unicodeRange,
    };
  });

  await test('U3 multiple blocked local candidates are removed with unicode-range', () => {
    const family = `${prefix}_mixed`;
    const style = addStyle(`
      @font-face {
        font-family: "${family}";
        src: local("${BLOCKED_FONT}"), local("${SECOND_BLOCKED_FONT}"), url("${ROBOTO}") format("woff2");
        unicode-range: U+1F300-1F5FF;
      }
    `);
    const rule = findFace(style, family);
    const src = rule?.style.getPropertyValue('src') || '';
    const unicodeRange = rule?.style.getPropertyValue('unicode-range') || '';
    return {
      pass: !!rule &&
        !/local\s*\(/i.test(src) &&
        /url\s*\(/i.test(src) &&
        unicodeRange.toUpperCase() === 'U+1F300-1F5FF',
      src,
      unicodeRange,
    };
  });

  await test('U4 local-only @font-face does not gain Web Font exemption', () => {
    const family = `${prefix}_local_only`;
    const style = addStyle(`
      @font-face {
        font-family: "${family}";
        src: local("${BLOCKED_FONT}");
        unicode-range: U+4E00-9FFF;
      }
      .${family} { font-family: "${family}", monospace; }
    `);
    const rule = findFace(style, family);
    const usage = Array.from(style.sheet.cssRules).find(rule =>
      rule.selectorText === `.${family}`
    )?.style.getPropertyValue('font-family') || '';
    const src = rule?.style.getPropertyValue('src') || '';
    return {
      pass: !!rule &&
        !/local\s*\(/i.test(src) &&
        !usage.toLowerCase().includes(family.toLowerCase()) &&
        usage.toLowerCase().includes('monospace'),
      src,
      usage,
    };
  });

  await test('U5 FontFace local() remains blocked with unicodeRange descriptor', async () => {
    if (typeof FontFace !== 'function') {
      return { status: 'SKIP', reason: 'FontFace API unsupported' };
    }
    const family = `${prefix}_constructor`;
    const face = new FontFace(
      family,
      `local("${BLOCKED_FONT}")`,
      { unicodeRange: 'U+4E00-9FFF' }
    );
    let outcome = 'loaded';
    try {
      await face.load();
    } catch {
      outcome = 'rejected';
    }
    return {
      pass: outcome === 'rejected' && face.unicodeRange.toUpperCase() === 'U+4E00-9FFF',
      outcome,
      unicodeRange: face.unicodeRange,
      fontFaceStatus: face.status,
    };
  });

  for (const style of styles) style.remove();

  const passed = results.filter(item => item.status === 'PASS').length;
  const failed = results.filter(item => item.status === 'FAIL' || item.status === 'ERROR');
  const skipped = results.filter(item => item.status === 'SKIP');
  const summary = {
    suite: 'unicode-range / local()',
    total: results.length,
    passed,
    failed: failed.length,
    skipped: skipped.length,
    browser: navigator.userAgent,
  };

  console.group(`[my-fingerprint] unicode-range / local(): ${passed}/${results.length} passed`);
  console.table(results.map(({ name, status, src, unicodeRange, usage, outcome, error }) => ({
    name, status, src, unicodeRange, usage, outcome, error,
  })));
  console.log('Summary:', summary);
  console.log('Detailed results:', results);
  console.groupEnd();

  return { summary, results };
})();
