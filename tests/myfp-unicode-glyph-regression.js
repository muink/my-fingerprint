/*
 * my-fingerprint — Unicode glyph fallback regression
 * Run in the page DevTools console with font spoofing enabled.
 *
 * Preconditions:
 *   - The fixture's blockedFont is installed/supported but NOT allowlisted.
 *   - Run myfp-font-environment-setup.js on this origin first, with font protection disabled.
 *   - Reload the page after changing the extension configuration.
 *
 * The blocked family must resolve to the same fallback as the explicit sans-serif baseline,
 * including for Unicode sequences that may require glyph fallback.
 */
(async () => {
  'use strict';

  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const BLOCKED_FONT = fontFixture.blockedFont;
  const BASELINE_FONT = 'sans-serif';
  const SIZE = 40;
  const SAMPLES = [
    ['Latin control', 'Hamburgefontsiv 012345'],
    ['Traditional Chinese', '繁體字測試'],
    ['Simplified Chinese', '汉字测试'],
    ['Japanese kana', 'あア漢字'],
    ['Korean Hangul', '한글 테스트'],
    ['Combining mark', 'e\u0301 A\u030A'],
    ['Emoji', '😀 🚀'],
    ['Emoji skin tone', '👍🏽'],
    ['Emoji ZWJ sequence', '👨‍👩‍👧‍👦'],
    ['Regional indicators', '🇹🇼 🇰🇷'],
    ['Variation selector', '✈️ ☎︎'],
    ['Mathematical alphanumerics', '𝔸𝟘 𝕏'],
    ['Musical symbol', '𝄞'],
    ['Supplementary CJK', '𠀋'],
    ['Arabic', 'العربية'],
    ['Hebrew', 'שלום'],
  ];

  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;white-space:pre;';
  document.documentElement.appendChild(root);

  const closeEnough = (a, b) =>
    Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.01;

  const readMetrics = (metrics) => {
    const fields = [
      'width',
      'actualBoundingBoxLeft',
      'actualBoundingBoxRight',
      'actualBoundingBoxAscent',
      'actualBoundingBoxDescent',
      'fontBoundingBoxAscent',
      'fontBoundingBoxDescent',
      'emHeightAscent',
      'emHeightDescent',
      'hangingBaseline',
      'alphabeticBaseline',
      'ideographicBaseline',
    ];
    return Object.fromEntries(fields
      .filter(key => typeof metrics[key] === 'number' && Number.isFinite(metrics[key]))
      .map(key => [key, metrics[key]]));
  };

  const equalMetrics = (a, b) =>
    Object.keys(b).every(key => closeEnough(a[key], b[key])) &&
    Object.keys(a).every(key => key in b);

  const hashPixels = (data) => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < data.length; i++) {
      hash ^= data[i];
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  };

  const renderCanvas = (sample, family) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 112;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.textBaseline = 'alphabetic';
    context.fillStyle = '#000';
    context.font = `${SIZE}px "${family}", ${BASELINE_FONT}`;
    const metrics = readMetrics(context.measureText(sample));
    context.fillText(sample, 8, 76);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return { metrics, pixelHash: hashPixels(pixels.data), exposedFont: context.font };
  };

  const renderBaselineCanvas = (sample) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 112;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.textBaseline = 'alphabetic';
    context.fillStyle = '#000';
    context.font = `${SIZE}px ${BASELINE_FONT}`;
    const metrics = readMetrics(context.measureText(sample));
    context.fillText(sample, 8, 76);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return { metrics, pixelHash: hashPixels(pixels.data), exposedFont: context.font };
  };

  const renderDom = (sample, family) => {
    const element = document.createElement('span');
    element.textContent = sample;
    element.style.cssText = `display:inline-block;font-size:${SIZE}px;line-height:normal;white-space:pre;font-family:${family};`;
    root.appendChild(element);
    const elementRect = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    const rangeRect = range.getBoundingClientRect();
    const result = {
      elementWidth: elementRect.width,
      elementHeight: elementRect.height,
      rangeWidth: rangeRect.width,
      rangeHeight: rangeRect.height,
      computedFont: getComputedStyle(element).fontFamily,
    };
    element.remove();
    return result;
  };

  const results = [];
  try {
    for (const [category, sample] of SAMPLES) {
      const candidateCanvas = renderCanvas(sample, BLOCKED_FONT);
      const baselineCanvas = renderBaselineCanvas(sample);
      const candidateDom = renderDom(sample, `"${BLOCKED_FONT}", ${BASELINE_FONT}`);
      const baselineDom = renderDom(sample, BASELINE_FONT);

      const canvasMetricsMatch = equalMetrics(candidateCanvas.metrics, baselineCanvas.metrics);
      const canvasPixelsMatch = candidateCanvas.pixelHash === baselineCanvas.pixelHash;
      const domMetricsMatch = [
        'elementWidth', 'elementHeight', 'rangeWidth', 'rangeHeight',
      ].every(key => closeEnough(candidateDom[key], baselineDom[key]));
      const computedFamilyFiltered =
        !candidateDom.computedFont.toLowerCase().includes(BLOCKED_FONT.toLowerCase()) &&
        candidateDom.computedFont.toLowerCase().includes(BASELINE_FONT);

      results.push({
        category,
        sample,
        pass: canvasMetricsMatch && canvasPixelsMatch && domMetricsMatch && computedFamilyFiltered,
        canvasMetricsMatch,
        canvasPixelsMatch,
        domMetricsMatch,
        computedFamilyFiltered,
        candidateHash: candidateCanvas.pixelHash,
        baselineHash: baselineCanvas.pixelHash,
        candidateWidth: candidateCanvas.metrics.width,
        baselineWidth: baselineCanvas.metrics.width,
        candidateDomWidth: candidateDom.elementWidth,
        baselineDomWidth: baselineDom.elementWidth,
      });
    }
  } finally {
    root.remove();
  }

  const passed = results.filter(item => item.pass).length;
  const failed = results.length - passed;
  console.group(`[my-fingerprint] Unicode glyph fallback: ${passed}/${results.length} passed`);
  console.table(results);
  console.log({ total: results.length, passed, failed, blockedFont: BLOCKED_FONT, baselineFont: BASELINE_FONT });
  console.groupEnd();

  return { summary: { total: results.length, passed, failed }, results };
})();
