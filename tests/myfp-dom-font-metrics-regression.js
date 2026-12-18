/*
 * my-fingerprint — DOM font metrics regression
 * Run in the page DevTools console with font spoofing enabled.
 *
 * Preconditions:
 *   - The fixture's blockedFont is installed and NOT in the active font allowlist.
 *   - Run myfp-font-environment-setup.js on this origin first (with font protection disabled).
 *   - Reload the page after changing the extension configuration.
 *
 * Compares DOM geometry APIs for a blocked family with an explicit sans-serif fallback.
 */
(async () => {
  'use strict';

  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const BLOCKED_FONT = fontFixture.blockedFont;
  const BASELINE_FONT = 'sans-serif';
  const SIZE = 32;
  const samples = [
    ['Latin', 'Hamburgefontsiv 012345'],
    ['CJK', '繁體中文漢字測試'],
    ['Hangul', '한글 테스트'],
    ['Emoji', '😀 🚀 👍🏽'],
    ['Mixed and wrapped', 'DOM font metrics should remain consistent across wrapped text and multiple lines in the layout box.'],
  ];

  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:-10000px;top:0;width:640px;opacity:0;pointer-events:none;';
  document.documentElement.appendChild(root);

  const closeEnough = (a, b) =>
    Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 0.05;

  const rectData = rect => ({
    x: rect.x,
    y: rect.y,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  });

  const readMetrics = (element) => {
    const range = document.createRange();
    range.selectNodeContents(element);

    return {
      offsetWidth: element.offsetWidth,
      offsetHeight: element.offsetHeight,
      offsetLeft: element.offsetLeft,
      offsetTop: element.offsetTop,
      clientWidth: element.clientWidth,
      clientHeight: element.clientHeight,
      boundingClientRect: rectData(element.getBoundingClientRect()),
      clientRects: Array.from(element.getClientRects(), rectData),
      rangeBoundingClientRect: rectData(range.getBoundingClientRect()),
      rangeClientRects: Array.from(range.getClientRects(), rectData),
      computedFont: getComputedStyle(element).fontFamily,
      declaredFont: element.style.fontFamily,
    };
  };

  const makeElement = (sample, family, wrapped) => {
    const element = document.createElement(wrapped ? 'div' : 'span');
    element.textContent = sample;
    element.style.cssText = [
      `font-family: ${family}`,
      `font-size: ${SIZE}px`,
      'font-weight: 400',
      'font-style: normal',
      'line-height: 1.25',
      'letter-spacing: 0.2px',
      'position:absolute;left:0;top:0;',
      wrapped
        ? 'display:block;width:240px;white-space:normal;overflow-wrap:normal;'
        : 'display:inline-block;white-space:pre;',
    ].join(';');
    root.appendChild(element);
    return element;
  };

  const compareRect = (a, b) =>
    Object.keys(b).every(key => closeEnough(a[key], b[key])) &&
    Object.keys(a).every(key => key in b);

  const compareRectLists = (a, b) =>
    a.length === b.length && a.every((rect, index) => compareRect(rect, b[index]));

  const compareMetrics = (candidate, baseline) => {
    const scalarKeys = [
      'offsetWidth', 'offsetHeight', 'offsetLeft', 'offsetTop',
      'clientWidth', 'clientHeight',
    ];
    const scalarMatch = scalarKeys.every(key => candidate[key] === baseline[key]);
    const boundingMatch = compareRect(candidate.boundingClientRect, baseline.boundingClientRect);
    const clientRectsMatch = compareRectLists(candidate.clientRects, baseline.clientRects);
    const rangeBoundingMatch =
      compareRect(candidate.rangeBoundingClientRect, baseline.rangeBoundingClientRect);
    const rangeClientRectsMatch =
      compareRectLists(candidate.rangeClientRects, baseline.rangeClientRects);
    const familyFiltered =
      !candidate.computedFont.toLowerCase().includes(BLOCKED_FONT.toLowerCase()) &&
      candidate.computedFont.toLowerCase().includes(BASELINE_FONT);
    return {
      pass: scalarMatch && boundingMatch && clientRectsMatch &&
        rangeBoundingMatch && rangeClientRectsMatch && familyFiltered,
      scalarMatch,
      boundingMatch,
      clientRectsMatch,
      rangeBoundingMatch,
      rangeClientRectsMatch,
      familyFiltered,
    };
  };

  const results = [];
  try {
    for (const [category, sample] of samples) {
      const wrapped = category === 'Mixed and wrapped';
      const candidate = makeElement(
        sample,
        `${BLOCKED_FONT}, ${BASELINE_FONT}`,
        wrapped
      );
      const baseline = makeElement(sample, BASELINE_FONT, wrapped);
      const candidateMetrics = readMetrics(candidate);
      const baselineMetrics = readMetrics(baseline);
      const comparison = compareMetrics(candidateMetrics, baselineMetrics);

      results.push({
        category,
        ...comparison,
        candidate: candidateMetrics,
        baseline: baselineMetrics,
      });
      candidate.remove();
      baseline.remove();
    }
  } finally {
    root.remove();
  }

  const passed = results.filter(item => item.pass).length;
  const summary = {
    suite: 'DOM font metrics',
    total: results.length,
    passed,
    failed: results.length - passed,
    browser: navigator.userAgent,
  };

  console.group(`[my-fingerprint] DOM font metrics: ${passed}/${results.length} passed`);
  console.table(results.map(({
    category, pass, scalarMatch, boundingMatch, clientRectsMatch,
    rangeBoundingMatch, rangeClientRectsMatch, familyFiltered,
  }) => ({
    category, pass, scalarMatch, boundingMatch, clientRectsMatch,
    rangeBoundingMatch, rangeClientRectsMatch, familyFiltered,
  })));
  console.log('Summary:', summary);
  console.log('Detailed results:', results);
  console.groupEnd();

  return { summary, results };
})();
