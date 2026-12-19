/*
 * my-fingerprint — native font fixture setup
 *
 * Run this in the page DevTools console while font protection is set to Default/off.
 * It probes actual local faces; it does not trust UA, platform, or Client Hints.
 *
 * Keep this page origin for the regression scripts: the selected pair is stored in
 * localStorage under __myfp_font_fixture.
 */
(async () => {
  'use strict';

  const STORAGE_KEY = '__myfp_font_fixture';
  const BASELINE_FONT = 'sans-serif';
  const FONT_SIZE = 48;
  const SAMPLE = 'Hamburgefontsiv 0123456789 Il1O0';

  const SERIF_CANDIDATES = [
    'Times New Roman', 'Georgia', 'Cambria', 'Palatino Linotype', 'Palatino',
    'Liberation Serif', 'DejaVu Serif', 'Noto Serif', 'Bitstream Charter',
    'Baskerville', 'Charter', 'PT Serif', 'Noto Serif Display',
  ];
  const MONO_CANDIDATES = [
    'Courier New', 'Consolas', 'Liberation Mono', 'DejaVu Sans Mono',
    'Noto Sans Mono', 'Ubuntu Mono', 'Nimbus Mono L', 'Nimbus Mono PS',
    'Noto Mono', 'Monaco', 'Menlo', 'Andale Mono', 'PT Mono', 'Droid Sans Mono',
  ];

  let storage;
  try {
    storage = window.localStorage;
    storage.removeItem(STORAGE_KEY);
  } catch {
    throw new Error('localStorage is unavailable. Run this on a regular HTTP(S) page, not an opaque-origin tab.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1100;
  canvas.height = 112;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas 2D is unavailable.');

  function render(fontName) {
    const family = fontName === BASELINE_FONT
      ? BASELINE_FONT
      : JSON.stringify(fontName) + ', ' + BASELINE_FONT;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.font = FONT_SIZE + 'px ' + family;
    context.textBaseline = 'alphabetic';
    context.fillStyle = '#000';
    context.fillText(SAMPLE, 8, 78);

    const metrics = context.measureText(SAMPLE);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 2166136261;
    for (let i = 0; i < pixels.length; i++) {
      hash ^= pixels[i];
      hash = Math.imul(hash, 16777619);
    }

    return {
      width: metrics.width,
      ascent: metrics.actualBoundingBoxAscent,
      descent: metrics.actualBoundingBoxDescent,
      pixelHash: (hash >>> 0).toString(16).padStart(8, '0'),
    };
  }

  const baseline = render(BASELINE_FONT);
  const reports = [];
  let probeId = 0;

  async function findCandidate(kind, names, references) {
    for (const name of names) {
      let measurement;
      try {
        const face = new FontFace(
          '__myfp_font_probe_' + (++probeId),
          'local(' + JSON.stringify(name) + ')',
        );
        await face.load();
        if (face.status !== 'loaded') throw new Error('local() did not load');
        measurement = render(name);
      } catch {
        reports.push({ kind, font: name, status: 'local() unavailable' });
        continue;
      }

      const distinct = references.every(reference =>
        Math.abs(measurement.width - reference.width) > 0.1 &&
        measurement.pixelHash !== reference.pixelHash
      );

      reports.push({
        kind,
        font: name,
        status: distinct ? 'selected' : 'same as reference',
        width: Number(measurement.width.toFixed(3)),
      });

      if (distinct) return { name, measurement };
    }
    return null;
  }

  const allowed = await findCandidate('ALW / serif', SERIF_CANDIDATES, [baseline]);
  if (!allowed) {
    console.table(reports);
    throw new Error('No installed serif candidate differs from sans-serif. Ensure font protection is Default/off, then retry.');
  }

  const blocked = await findCandidate('BLK / monospace', MONO_CANDIDATES, [
    baseline,
    allowed.measurement,
  ]);
  if (!blocked) {
    console.table(reports);
    throw new Error('No installed monospace candidate differs from both baselines. Ensure font protection is Default/off, then retry.');
  }

  const fixture = {
    version: 1,
    allowedFont: allowed.name,
    blockedFont: blocked.name,
    baselineFont: BASELINE_FONT,
    detectedAt: new Date().toISOString(),
    measurements: {
      baseline,
      allowed: allowed.measurement,
      blocked: blocked.measurement,
    },
  };

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(fixture));
  } catch {
    throw new Error('Could not save the font fixture to localStorage.');
  }

  console.table(reports);
  console.log('[my-fingerprint] Native font fixture selected:', fixture);
  console.log('Next: include allowedFont in action.fonts.allowlist; keep blockedFont in action.fonts.supported but out of the allowlist.');
  console.log('Then enable font protection, reload this same-origin page, and run the regression scripts.');
})();