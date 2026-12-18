// my-fingerprint — Font Loading API / Resource Timing side-channel regression
// Scope: FontFaceSet.check(), FontFaceSet.load(), and Resource Timing.
// Run on a fresh same-origin page with font spoofing enabled, after the setup fixture has been created.
// Preconditions:
//   - Run myfp-font-environment-setup.js on this origin first (with font protection disabled).
//   - The fixture's blockedFont is in the active blocked-font list.
//   - Reload the page after changing the extension configuration.
//   - Run once per browser. FontFaceSet.check() is recorded, not treated as
//     an installed-font check: it reports pending FontFaceSet loads, not OS font availability.

(async () => {
  'use strict';

  const fonts = document.fonts;
  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const BLOCKED_FONT = fontFixture.blockedFont;
  const ROBOTO =
    'https://fonts.gstatic.com/s/roboto/v30/KFOmCnqEu92Fr1Mu4mxK.woff2';
  const PREFIX = `__myfp_font_loading_${Date.now()}_`;
  const styles = [];
  const results = [];

  const normalize = value =>
    String(value || '').replace(/^["']|["']$/g, '').trim().toLowerCase();

  const fontSpec = family => `16px "${family}"`;

  const addStyle = css => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    styles.push(style);
    return style;
  };

  const findFace = (style, family) =>
    Array.from(style.sheet.cssRules).find(rule =>
      rule.type === 5 &&
      normalize(rule.style.getPropertyValue('font-family')) === normalize(family)
    );

  const resourceEntries = url =>
    performance.getEntriesByName(url).filter(entry => entry.entryType === 'resource');

  const test = async (name, run) => {
    try {
      const detail = await run();
      results.push({
        name,
        status: detail.pass === true ? 'PASS' : detail.pass === false ? 'FAIL' : 'INFO',
        ...detail,
      });
    } catch (error) {
      results.push({
        name,
        status: 'ERROR',
        error: String(error?.stack || error),
      });
    }
  };

  // S1 — check() reports FontFaceSet loading state, not OS font availability.
  // The placeholder may already be loaded by the time this script runs, so
  // checkBefore is intentionally informational rather than fixed to false.
  await test('S1 blocked-font load hides its internal placeholder', async () => {
    const spec = fontSpec(BLOCKED_FONT);
    const checkBefore = fonts.check(spec, 'A');
    const loaded = await fonts.load(spec, 'A');
    const checkAfter = fonts.check(spec, 'A');

    return {
      pass: typeof checkBefore === 'boolean' &&
        Array.isArray(loaded) &&
        loaded.length === 0 &&
        checkAfter === true,
      checkBefore,
      loadReturnedCount: loaded.length,
      checkAfter,
    };
  });

  // S2 — nonexistent names are not availability probes.
  await test('S2 unknown-font check/load does not report system availability', async () => {
    const family = `${PREFIX}does_not_exist`;
    const spec = fontSpec(family);
    const checkBefore = fonts.check(spec, 'A');
    const loaded = await fonts.load(spec, 'A');
    const checkAfter = fonts.check(spec, 'A');

    return {
      pass: checkBefore === true &&
        Array.isArray(loaded) &&
        loaded.length === 0 &&
        checkAfter === true,
      checkBefore,
      loadReturnedCount: loaded.length,
      checkAfter,
    };
  });

  // S3 — blocked local() must be removed; the explicit URL font remains observable.
  await test('S3 URL-backed face loads and appears in Resource Timing', async () => {
    const family = `${PREFIX}remote`;
    const url = `${ROBOTO}?myfp=${encodeURIComponent(family)}`;
    const style = addStyle(`
      @font-face {
        font-family: "${family}";
        src: local("${BLOCKED_FONT}"), url("${url}") format("woff2");
        unicode-range: U+0041-005A;
      }
    `);

    const rule = findFace(style, family);
    const src = rule?.style.getPropertyValue('src') || '';
    const unicodeRange = rule?.style.getPropertyValue('unicode-range') || '';
    const rangeMatchesExpected = /^U\+0*41-0*5A$/i.test(unicodeRange.trim());
    const spec = fontSpec(family);
    const checkBefore = fonts.check(spec, 'A');
    const loaded = await fonts.load(spec, 'A');
    const checkAfter = fonts.check(spec, 'A');
    const face = loaded.find(item => normalize(item.family) === normalize(family));
    const entries = resourceEntries(url);
    const timing = entries.map(entry => ({
      name: entry.name,
      initiatorType: entry.initiatorType,
      duration: entry.duration,
      transferSize: entry.transferSize,
      responseEnd: entry.responseEnd,
    }));

    return {
      pass: !!rule &&
        !/local\s*\(/i.test(src) &&
        /url\s*\(/i.test(src) &&
        rangeMatchesExpected &&
        checkBefore === false &&
        !!face &&
        face.status === 'loaded' &&
        checkAfter === true &&
        entries.length > 0,
      src,
      unicodeRange,
      rangeMatchesExpected,
      checkBefore,
      loadedFamilies: loaded.map(item => item.family),
      faceStatus: face?.status,
      checkAfter,
      resourceTimingCount: entries.length,
      resourceTiming: timing,
    };
  });

  // S4 — a character outside unicode-range must not trigger the URL request.
  await test('S4 non-matching unicode-range produces no font request', async () => {
    const family = `${PREFIX}out_of_range`;
    const url = `${ROBOTO}?myfp=${encodeURIComponent(family)}`;
    const style = addStyle(`
      @font-face {
        font-family: "${family}";
        src: local("${BLOCKED_FONT}"), url("${url}") format("woff2");
        unicode-range: U+4E00-9FFF;
      }
    `);

    const rule = findFace(style, family);
    const src = rule?.style.getPropertyValue('src') || '';
    const spec = fontSpec(family);
    const check = fonts.check(spec, 'A');
    const loaded = await fonts.load(spec, 'A');
    const entries = resourceEntries(url);

    return {
      pass: !!rule &&
        !/local\s*\(/i.test(src) &&
        /url\s*\(/i.test(src) &&
        check === true &&
        loaded.length === 0 &&
        entries.length === 0,
      src,
      unicodeRange: rule?.style.getPropertyValue('unicode-range') || '',
      check,
      loadReturnedCount: loaded.length,
      resourceTimingCount: entries.length,
    };
  });

  for (const style of styles) style.remove();

  const passed = results.filter(item => item.status === 'PASS').length;
  const failed = results.filter(item =>
    item.status === 'FAIL' || item.status === 'ERROR'
  ).length;
  const summary = {
    suite: 'Font Loading API / Resource Timing',
    total: results.length,
    passed,
    failed,
    browser: navigator.userAgent,
  };

  console.group(`[my-fingerprint] Font Loading API / Resource Timing: ${passed}/${results.length} passed`);
  console.table(results.map(({ name, status, checkBefore, checkAfter, resourceTimingCount, error }) => ({
    name, status, checkBefore, checkAfter, resourceTimingCount, error,
  })));
  console.log('Summary:', summary);
  console.log('Detailed results:', results);
  console.groupEnd();

  return { summary, results };
})();
