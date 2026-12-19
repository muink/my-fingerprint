// my-fingerprint — CSS Web Font regression
// Scope: css.ts + canvas.ts
// Separate from FontFace / FontFaceSet regression.
// Run in a fresh same-origin page after myfp-font-environment-setup.js; font protection must be disabled during setup.
// Requires network access to the Google Fonts WOFF2 URL below.

(async () => {
  'use strict';

  const id = Date.now();
  const fonts = document.fonts;

  const ROBOTO =
    'https://fonts.gstatic.com/s/roboto/v30/KFOmCnqEu92Fr1Mu4mxK.woff2';

  const lateFamily = `__myfp_late_${id}`;
  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const mixedFamily = fontFixture.blockedFont;
  const localAlias = `__myfp_local_${id}`;
  const sameSheetFamily = `__myfp_same_${id}`;

  const results = [];

  const record = (name, checks, details = {}) => {
    const failed = Object.entries(checks)
      .filter(([, value]) => value !== true)
      .map(([key]) => key);

    results.push({
      name,
      status: failed.length ? 'FAIL' : 'PASS',
      checks,
      failed,
      details
    });
  };

  const normalize = value =>
    String(value || '').replace(/^["']|["']$/g, '').trim().toLowerCase();

  function addStyle(css) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    return style;
  }

  function findRule(style, selector) {
    return Array.from(style.sheet.cssRules).find(
      rule => rule.selectorText === selector
    );
  }

  function findFaceRule(style, family) {
    return Array.from(style.sheet.cssRules).find(rule =>
      rule.type === 5 &&
      normalize(rule.style.getPropertyValue('font-family')) === normalize(family)
    );
  }

  // ----------------------------------------------------------
  // WF1 — CSS usage declared before @font-face
  // ----------------------------------------------------------

  let usageStyle;
  let faceStyle;
  let sameStyle;

  try {
    usageStyle = addStyle(`
      .late-test {
        font-family: "${lateFamily}", serif;
      }

      .mixed-test {
        font-family: "${mixedFamily}", serif;
      }

      .local-only-test {
        font-family: "${localAlias}", serif;
      }
    `);

    const beforeLate = findRule(usageStyle, '.late-test')
      .style.getPropertyValue('font-family');

    const beforeMixed = findRule(usageStyle, '.mixed-test')
      .style.getPropertyValue('font-family');

    record('WF1 — blocked font initially filtered', {
      lateFamilyFiltered: !beforeLate.toLowerCase().includes(lateFamily.toLowerCase()),
      blockedFamilyFiltered: !beforeMixed.toLowerCase().includes(mixedFamily.toLowerCase())
    }, {
      beforeLate,
      beforeMixed
    });
  } catch (error) {
    record('WF1 — blocked font initially filtered', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ----------------------------------------------------------
  // WF2 — URL-backed @font-face dynamically restores usage
  // ----------------------------------------------------------

  try {
    faceStyle = addStyle(`
      @font-face {
        font-family: "${lateFamily}";
        src: url("${ROBOTO}") format("woff2");
        font-weight: 400;
      }

      @font-face {
        font-family: "${mixedFamily}";
        src: local("${mixedFamily}"),
             url("${ROBOTO}") format("woff2");
        font-weight: 400;
      }

      @font-face {
        font-family: "${localAlias}";
        src: local("${mixedFamily}");
      }
    `);

    const readUsage = () => ({
      late: findRule(usageStyle, '.late-test')
        .style.getPropertyValue('font-family'),
      mixed: findRule(usageStyle, '.mixed-test')
        .style.getPropertyValue('font-family')
    });

    const immediate = readUsage();

    const afterLate = immediate.late;
    const afterMixed = immediate.mixed;

    const afterLocalOnly = findRule(usageStyle, '.local-only-test')
      .style.getPropertyValue('font-family');

    record('WF2 — Web Font registry and declaration refresh', {
      lateFamilyRestored: afterLate.toLowerCase().includes(lateFamily.toLowerCase()),
      mixedBlockedFamilyRestored: afterMixed.toLowerCase().includes(mixedFamily.toLowerCase()),
      localOnlyAliasStillBlocked: !afterLocalOnly.toLowerCase().includes(localAlias.toLowerCase())
    }, {
      afterLate,
      afterMixed,
      afterLocalOnly
    });
  } catch (error) {
    record('WF2 — Web Font registry and declaration refresh', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ----------------------------------------------------------
  // WF3 — mixed local() + url() source filtering
  // ----------------------------------------------------------

  try {
    const mixedRule = findFaceRule(faceStyle, mixedFamily);
    const src = mixedRule?.style.getPropertyValue('src') || '';

    record('WF3 — blocked local source removed, URL retained', {
      faceRuleExists: !!mixedRule,
      urlSourceRetained: /url\s*\(/i.test(src),
      blockedLocalSourceRemoved: !/local\s*\(/i.test(src)
    }, {
      src,
      rules: Array.from(faceStyle.sheet.cssRules).map(rule => ({
        type: rule.type,
        cssText: rule.cssText,
        family: rule.style?.getPropertyValue('font-family'),
        src: rule.style?.getPropertyValue('src')
      }))
    });
  } catch (error) {
    record('WF3 — mixed source filtering', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ----------------------------------------------------------
  // WF4 — local-only alias must not receive Web Font exemption
  // ----------------------------------------------------------

  try {
    const localRule = findFaceRule(faceStyle, localAlias);
    const src = localRule?.style.getPropertyValue('src') || '';

    const usage = findRule(usageStyle, '.local-only-test')
      .style.getPropertyValue('font-family');

    record('WF4 — local-only alias cannot bypass blocklist', {
      faceRuleExists: !!localRule,
      localSourceRemoved: !src,
      aliasNotRegisteredAsWebFont: !usage.toLowerCase().includes(localAlias.toLowerCase())
    }, {
      src,
      usage
    });
  } catch (error) {
    record('WF4 — local-only alias', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ----------------------------------------------------------
  // WF5 — same stylesheet: usage before @font-face
  // ----------------------------------------------------------

  try {
    sameStyle = addStyle(`
      .same-sheet-test {
        font-family: "${sameSheetFamily}", serif;
      }

      @font-face {
        font-family: "${sameSheetFamily}";
        src: url("${ROBOTO}") format("woff2");
      }
    `);

    const usage = findRule(sameStyle, '.same-sheet-test')
      .style.getPropertyValue('font-family');

    record('WF5 — same-sheet rule order independent', {
      webFontFamilyPreserved: usage.toLowerCase().includes(sameSheetFamily.toLowerCase())
    }, { usage });
  } catch (error) {
    record('WF5 — same-sheet rule order', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ----------------------------------------------------------
  // WF6 — FontFaceSet.load returns CSS face, not hidden placeholder
  // ----------------------------------------------------------

  let mixedFaces = [];
  let lateFaces = [];

  try {
    [lateFaces, mixedFaces] = await Promise.all([
      fonts.load(`32px "${lateFamily}"`, 'Hamburgefontsiv 0123456789'),
      fonts.load(`32px "${mixedFamily}"`, 'Hamburgefontsiv 0123456789')
    ]);

    record('WF6 — CSS Web Fonts load successfully', {
      lateFaceReturned: lateFaces.some(face =>
        normalize(face.family) === normalize(lateFamily)
      ),
      mixedFaceReturned: mixedFaces.some(face =>
        normalize(face.family) === normalize(mixedFamily)
      ),
      noHiddenPlaceholderReturned: !mixedFaces.some(face =>
        normalize(face.family) === mixedFamily.toLowerCase() &&
        face.status !== 'loaded'
      )
    }, {
      lateFaces: lateFaces.map(face => ({
        family: face.family,
        status: face.status
      })),
      mixedFaces: mixedFaces.map(face => ({
        family: face.family,
        status: face.status
      }))
    });
  } catch (error) {
    record('WF6 — CSS Web Fonts loading', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ----------------------------------------------------------
  // WF7 — Canvas must allow registered Web Font
  // ----------------------------------------------------------

  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');

    if (!context) throw new Error('Canvas 2D unavailable');

    const textSamples = [
      'Hamburgefontsiv',
      'iiiiiiiiii',
      'WWWWWWWWWW',
      '0123456789',
      'The quick brown fox 0123456789'
    ];

    context.font = `32px "${mixedFamily}"`;
    const webFontGetterPreserved =
      context.font === `32px "${mixedFamily}"`;

    const webWidths = textSamples.map(text =>
      context.measureText(text).width
    );

    context.font = '32px sans-serif';
    const fallbackWidths = textSamples.map(text =>
      context.measureText(text).width
    );

    const widthDifferences = webWidths.map((width, i) =>
      Math.abs(width - fallbackWidths[i])
    );

    record('WF7 — Canvas uses registered Web Font', {
      canvasGetterPreserved: webFontGetterPreserved,
      fontFaceLoaded: mixedFaces.some(face => face.status === 'loaded'),
      measurementDiffersFromSansSerif: widthDifferences.some(diff => diff > 0.5)
    }, {
      webWidths,
      fallbackWidths,
      widthDifferences
    });
  } catch (error) {
    record('WF7 — Canvas Web Font', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ----------------------------------------------------------
  // WF8 — removing @font-face stylesheet revokes Web Font exemption
  // ----------------------------------------------------------

  try {
    faceStyle.remove();

    // Allow MutationObserver to process the removal.
    await new Promise(resolve => setTimeout(resolve, 0));

    const afterRemoval = findRule(usageStyle, '.mixed-test')
      .style.getPropertyValue('font-family');

    record('WF8 — removed Web Font is blocked again', {
      blockedFamilyFiltered: !afterRemoval.toLowerCase().includes(mixedFamily.toLowerCase()),
      lateFamilyFiltered: !findRule(usageStyle, '.late-test')
        .style.getPropertyValue('font-family')
        .toLowerCase()
        .includes(lateFamily.toLowerCase())
    }, { afterRemoval });
  } catch (error) {
    record('WF8 — removed Web Font is blocked again', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // Clean up test styles so the next run starts without stale Web Fonts.
  usageStyle?.remove();
  faceStyle?.remove();
  sameStyle?.remove();

  // ----------------------------------------------------------
  // Summary
  // ----------------------------------------------------------

  const summary = {
    suite: 'CSS Web Font',
    total: results.length,
    passed: results.filter(r => r.status === 'PASS').length,
    failed: results.filter(r => r.status === 'FAIL').length,
    browser: navigator.userAgent,
    fontUrl: ROBOTO
  };

  console.group('[my-fingerprint] CSS Web Font regression');
  console.table(results.map(r => ({
    name: r.name,
    status: r.status,
    failed: r.failed.join(', ')
  })));
  console.log('Summary:', summary);
  console.log('Detailed results:', results);
  console.groupEnd();

  return { summary, results };
})();
