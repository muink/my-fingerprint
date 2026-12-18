/*
 * my-fingerprint — Generic / system font diagnostic
 * Scope: CSS generic families resolved by the browser/OS.
 * Run once with font protection disabled to capture the native baseline, then
 * enable the target font profile, reload, and run again to compare.
 *
 * The baseline is stored in same-origin localStorage. Numeric Canvas TextMetrics and
 * DOM dimensions are compared; pixel hashes are excluded because Canvas noise may vary.
 * Clear __myfp_generic_font_baseline_v1 to capture a new native baseline.
 */
(() => {
  'use strict';

  const SIZE = 40;
  const GENERIC_FAMILIES = [
    'serif',
    'sans-serif',
    'monospace',
    'cursive',
    'fantasy',
    'system-ui',
    'ui-serif',
    'ui-sans-serif',
    'ui-monospace',
    'ui-rounded',
    'math',
    'emoji',
    'fangsong',
  ];
  const SAMPLES = [
    ['Latin', 'Hamburgefontsiv 012345'],
    ['CJK', '繁體中文漢字測試'],
    ['Emoji', '😀 🚀 👍🏽'],
  ];

  const BASELINE_KEY = '__myfp_generic_font_baseline_v1';
  const browserIdentity = (() => {
    const ua = navigator.userAgent;
    const firefox = ua.match(/Firefox\/(\d+)/);
    const edge = ua.match(/Edg\/(\d+)/);
    const chromium = ua.match(/(?:Chrome|Chromium)\/(\d+)/);
    const match = firefox || edge || chromium;
    return {
      engine: firefox ? 'Firefox' : edge ? 'Edge' : chromium ? 'Chromium' : 'unknown',
      major: match ? Number(match[1]) : 0,
    };
  })();

  const readComparableMetrics = record => ({
    canvas: {
      fontReadback: record.canvas.fontReadback,
      metrics: record.canvas.metrics,
    },
    dom: record.dom,
  });

  const metricsEqual = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') {
      return Math.abs(a - b) <= 0.05;
    }
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
      keys.every(key => metricsEqual(a[key], b[key]));
  };

  const compareWithNativeBaseline = () => {
    let baseline;
    try {
      baseline = JSON.parse(localStorage.getItem(BASELINE_KEY) || 'null');
    } catch (error) {
      return { status: 'STORAGE_UNAVAILABLE', error: String(error) };
    }

    const currentRecords = records.map(record => ({
      family: record.family,
      category: record.category,
      ...readComparableMetrics(record),
    }));

    if (!baseline) {
      try {
        localStorage.setItem(BASELINE_KEY, JSON.stringify({
          version: 1,
          browser: browserIdentity,
          records: currentRecords,
        }));
        return {
          status: 'BASELINE_CAPTURED',
          total: currentRecords.length,
          next: 'Enable the target font profile, reload, and run this script again.',
        };
      } catch (error) {
        return { status: 'STORAGE_UNAVAILABLE', error: String(error) };
      }
    }

    if (baseline.version !== 1 ||
        baseline.browser?.engine !== browserIdentity.engine ||
        baseline.browser?.major !== browserIdentity.major) {
      return {
        status: 'BASELINE_MISMATCH',
        baselineBrowser: baseline.browser,
        currentBrowser: browserIdentity,
        next: `Clear localStorage key ${BASELINE_KEY} and capture a new baseline.`,
      };
    }

    const baselineByKey = new Map(
      baseline.records.map(record => [`${record.family}|${record.category}`, record])
    );
    const changed = [];
    let unchanged = 0;

    for (const current of currentRecords) {
      const key = `${current.family}|${current.category}`;
      const previous = baselineByKey.get(key);
      if (previous && metricsEqual(readComparableMetrics(previous), readComparableMetrics(current))) {
        unchanged++;
      } else {
        changed.push({
          family: current.family,
          category: current.category,
          baselineCanvasWidth: previous?.canvas?.metrics?.width ?? null,
          currentCanvasWidth: current.canvas.metrics.width,
          baselineDomWidth: previous?.dom?.element?.width ?? null,
          currentDomWidth: current.dom.element.width,
        });
      }
    }

    const baselineSystemUi = baselineByKey.get('system-ui|Latin');
    const currentSystemUi = currentRecords.find(
      record => record.family === 'system-ui' && record.category === 'Latin'
    );

    return {
      status: 'COMPARED',
      total: currentRecords.length,
      unchanged,
      changed: changed.length,
      changedRecords: changed,
      systemUiLatin: baselineSystemUi && currentSystemUi ? {
        baselineCanvasWidth: baselineSystemUi.canvas.metrics.width,
        currentCanvasWidth: currentSystemUi.canvas.metrics.width,
        delta: Number((
          currentSystemUi.canvas.metrics.width - baselineSystemUi.canvas.metrics.width
        ).toFixed(3)),
      } : null,
      pixelHashesCompared: false,
    };
  };

  const root = document.createElement('div');
  root.style.cssText =
    'position:fixed;left:-10000px;top:0;visibility:hidden;white-space:pre;';
  document.documentElement.appendChild(root);

  const hashBytes = data => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < data.length; i++) {
      hash ^= data[i];
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  };

  const readTextMetrics = metrics => {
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
      .map(key => [key, Number(metrics[key].toFixed(3))]));
  };

  const measureCanvas = (sample, family) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 112;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.textBaseline = 'alphabetic';
    context.fillStyle = '#000';
    context.font = `${SIZE}px ${family}`;
    const textMetrics = readTextMetrics(context.measureText(sample));
    context.fillText(sample, 8, 76);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);

    return {
      fontReadback: context.font,
      metrics: textMetrics,
      pixelHash: hashBytes(pixels.data),
    };
  };

  const measureDom = (sample, family) => {
    const element = document.createElement('span');
    element.textContent = sample;
    element.style.cssText = [
      'display:inline-block',
      'white-space:pre',
      `font-family:${family}`,
      `font-size:${SIZE}px`,
      'line-height:normal',
    ].join(';');
    root.appendChild(element);

    const rect = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    const rangeRect = range.getBoundingClientRect();
    const result = {
      computedFont: getComputedStyle(element).fontFamily,
      element: {
        width: Number(rect.width.toFixed(3)),
        height: Number(rect.height.toFixed(3)),
      },
      range: {
        width: Number(rangeRect.width.toFixed(3)),
        height: Number(rangeRect.height.toFixed(3)),
      },
    };
    element.remove();
    return result;
  };

  const records = [];
  try {
    for (const family of GENERIC_FAMILIES) {
      for (const [category, sample] of SAMPLES) {
        records.push({
          family,
          category,
          canvas: measureCanvas(sample, family),
          dom: measureDom(sample, family),
        });
      }
    }
  } finally {
    root.remove();
  }

  const signatures = records.map(record => ({
    family: record.family,
    category: record.category,
    signature: [
      record.canvas.pixelHash,
      record.canvas.metrics.width,
      record.canvas.metrics.actualBoundingBoxAscent,
      record.canvas.metrics.actualBoundingBoxDescent,
      record.dom.element.width,
      record.dom.element.height,
      record.dom.range.width,
      record.dom.range.height,
    ].join('|'),
  }));

  const groups = [];
  for (const item of signatures) {
    let group = groups.find(entry =>
      entry.category === item.category && entry.signature === item.signature
    );
    if (!group) {
      group = { category: item.category, families: [], signature: item.signature };
      groups.push(group);
    }
    group.families.push(item.family);
  }

  const comparison = compareWithNativeBaseline();

  const result = {
    suite: 'Generic / system font diagnostic',
    comparison,
    browser: navigator.userAgent,
    platform: navigator.platform,
    language: navigator.language,
    genericFamilies: GENERIC_FAMILIES,
    sampleCount: SAMPLES.length,
    distinctMetricGroupsBySample: groups.map(({ category, families }) => ({
      category,
      families,
    })),
    records,
  };

  console.group('[my-fingerprint] Generic / system font diagnostic');
  console.log({
    browser: result.browser,
    platform: result.platform,
    genericFamilies: GENERIC_FAMILIES.length,
    samples: SAMPLES.length,
    measurements: records.length,
  });
  console.table(groups.map(({ category, families }) => ({
    category,
    familyCount: families.length,
    families: families.join(', '),
  })));
  console.log('Native baseline comparison:', comparison);
  if (comparison.changedRecords?.length) {
    console.table(comparison.changedRecords);
  }
  console.log('Detailed snapshot:', result);
  console.groupEnd();

  return result;
})();
