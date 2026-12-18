/*
 * my-fingerprint — Generic / system font diagnostic
 * Scope: CSS generic families resolved by the browser/OS.
 * Run with font spoofing enabled; use the same browser version on each OS when comparing.
 *
 * This is a diagnostic snapshot, not a pass/fail regression. Generic family names
 * are intentionally allowed and their actual font resolution is platform-dependent.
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

  const result = {
    suite: 'Generic / system font diagnostic',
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
  console.log('Detailed snapshot:', result);
  console.groupEnd();

  return result;
})();
