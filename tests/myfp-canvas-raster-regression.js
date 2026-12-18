/*
 * my-fingerprint — Canvas text raster regression
 * Scope: CanvasRenderingContext2D / OffscreenCanvasRenderingContext2D.
 * Run in the page DevTools console with font spoofing enabled.
 *
 * Preconditions:
 *   - The fixture's blockedFont is installed, differs from sans-serif, and is NOT allowlisted.
 *   - Run myfp-font-environment-setup.js on this origin first (with font protection disabled).
 *   - Reload the page after changing the extension configuration.
 *
 * Compares all exposed TextMetrics fields and pixel output for fillText/strokeText.
 */
(async () => {
  'use strict';

  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const BLOCKED_FONT = fontFixture.blockedFont;
  const BASELINE_FONT = 'sans-serif';
  const FONT_SIZE = 40;
  const WIDTH = 720;
  const HEIGHT = 128;
  const SAMPLES = [
    ['Latin', 'Hamburgefontsiv 012345'],
    ['CJK', '繁體中文漢字測試'],
    ['Emoji', '😀 🚀 👍🏽'],
    ['Arabic', 'العربية 123'],
  ];

  const closeEnough = (a, b) =>
    Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.01;

  const hashBytes = data => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < data.length; i++) {
      hash ^= data[i];
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  };

  const readMetrics = metrics => {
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

  const metricsMatch = (a, b) =>
    Object.keys(a).length > 0 &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => key in b && closeEnough(a[key], b[key]));

  const createSurface = kind => {
    if (kind === 'Canvas2D') {
      const canvas = document.createElement('canvas');
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      return context ? { canvas, context } : null;
    }

    if (typeof OffscreenCanvas !== 'function') return null;
    const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    return context ? { canvas, context } : null;
  };

  const render = async (kind, operation, sample, family) => {
    const surface = createSurface(kind);
    if (!surface) return null;

    const { canvas, context } = surface;
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.textBaseline = 'alphabetic';
    context.textAlign = 'left';
    context.lineWidth = 2.25;
    context.lineJoin = 'round';
    context.fillStyle = '#17263a';
    context.strokeStyle = '#17263a';
    context.font = `${FONT_SIZE}px ${family}`;

    const exposedFont = context.font;
    const metrics = readMetrics(context.measureText(sample));

    if (operation === 'fillText') {
      context.fillText(sample, 12, 88);
    } else {
      context.strokeText(sample, 12, 88);
    }

    const pixels = context.getImageData(0, 0, WIDTH, HEIGHT);
    const pixelHash = hashBytes(pixels.data);

    let exportHash = null;
    if (kind === 'Canvas2D' && typeof canvas.toDataURL === 'function') {
      exportHash = hashBytes(new TextEncoder().encode(canvas.toDataURL('image/png')));
    } else if (kind === 'OffscreenCanvas' && typeof canvas.convertToBlob === 'function') {
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      exportHash = hashBytes(new Uint8Array(await blob.arrayBuffer()));
    }

    return { metrics, pixelHash, exportHash, exposedFont };
  };

  const results = [];
  for (const kind of ['Canvas2D', 'OffscreenCanvas']) {
    if (!createSurface(kind)) {
      results.push({
        kind,
        status: 'SKIP',
        reason: `${kind} is unavailable`,
      });
      continue;
    }

    for (const operation of ['fillText', 'strokeText']) {
      for (const [category, sample] of SAMPLES) {
        const candidate = await render(
          kind,
          operation,
          sample,
          `"${BLOCKED_FONT}", ${BASELINE_FONT}`
        );
        const baseline = await render(kind, operation, sample, BASELINE_FONT);

        const textMetricsMatch = metricsMatch(candidate.metrics, baseline.metrics);
        const pixelsMatch = candidate.pixelHash === baseline.pixelHash;
        const exportSupported = candidate.exportHash !== null && baseline.exportHash !== null;
        const exportMatch = exportSupported
          ? candidate.exportHash === baseline.exportHash
          : null;

        results.push({
          kind,
          operation,
          category,
          pass: textMetricsMatch && pixelsMatch && (exportMatch !== false),
          textMetricsMatch,
          pixelsMatch,
          exportSupported,
          exportMatch,
          candidateHash: candidate.pixelHash,
          baselineHash: baseline.pixelHash,
          candidateExportHash: candidate.exportHash,
          baselineExportHash: baseline.exportHash,
          exposedFont: candidate.exposedFont,
        });
      }
    }
  }

  const executed = results.filter(item => item.status !== 'SKIP');
  const passed = executed.filter(item => item.pass).length;
  const failed = executed.length - passed;
  const skipped = results.filter(item => item.status === 'SKIP').length;
  const summary = {
    suite: 'Canvas text raster',
    total: results.length,
    passed,
    failed,
    skipped,
    browser: navigator.userAgent,
  };

  console.group(`[my-fingerprint] Canvas text raster: ${passed}/${executed.length} passed`);
  console.table(results.map(({
    kind, operation, category, status, pass, textMetricsMatch,
    pixelsMatch, exportSupported, exportMatch, reason,
  }) => ({
    kind, operation, category, status: status || (pass ? 'PASS' : 'FAIL'),
    textMetricsMatch, pixelsMatch, exportSupported, exportMatch, reason,
  })));
  console.log('Summary:', summary);
  console.log('Detailed results:', results);
  console.groupEnd();

  return { summary, results };
})();
