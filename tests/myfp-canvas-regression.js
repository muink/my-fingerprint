/*
 * my-fingerprint: canvas.ts regression checks
 * Run this whole file in the DevTools console of a page where my-fingerprint is enabled.
 *
 * Preconditions:
 *   - My Fingerprint is enabled and window.my_fingerprint?.hooked === true.
 *   - Font spoofing is enabled (fp.other.font is not the default mode).
 *   - Georgia is in action.fonts.allowlist.
 *   - Segoe UI is in action.fonts.supported and is NOT in the allowlist.
 *   - Reload the page after changing the extension configuration.
 *
 * The probe family must NOT be in the configured font allowlist.
 */
(() => {
  const sample = 'iiiiiiii WWWWWWWW 0123456789';

  function measure(family) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    ctx.font = `32px "${family}"`;

    const m = ctx.measureText(sample);

    return {
      exposedFont: ctx.font,
      width: m.width,
      ascent: m.actualBoundingBoxAscent,
      descent: m.actualBoundingBoxDescent
    };
  }

  const generic = measure('sans-serif');
  const allowed = measure('Georgia');
  const blocked = measure('Segoe UI');

  const monoCanvas = document.createElement('canvas');
  const monoContext = monoCanvas.getContext('2d');
  monoContext.font = '32px monospace';
  const monoWidth = monoContext.measureText(sample).width;
  monoContext.font = '32px "Segoe UI", monospace';
  const blockedMonoWidth = monoContext.measureText(sample).width;

  let offscreenResult = { supported: false };
  if (typeof OffscreenCanvas === 'function') {
    const offscreenContext = new OffscreenCanvas(100, 100).getContext('2d');
    if (offscreenContext) {
      offscreenContext.font = 'italic 12pt "Segoe UI", serif';
      const exposedFont = offscreenContext.font;
      const blockedWidth = offscreenContext.measureText(sample).width;
      offscreenContext.font = 'italic 12pt sans-serif';
      const fallbackWidth = offscreenContext.measureText(sample).width;
      offscreenResult = {
        supported: true,
        fontValuePreserved: exposedFont === 'italic 12pt "Segoe UI", serif',
        blockedMatchesFallback: Math.abs(blockedWidth - fallbackWidth) < 0.01
      };
    }
  }



  return {
    generic,
    allowed,
    blocked,
    allowedDiffersFromGeneric:
      Math.abs(allowed.width - generic.width) > 0.01,
    blockedMatchesGeneric:
      Math.abs(blocked.width - generic.width) < 0.01,
    genericMonospacePreserved: Math.abs(blockedMonoWidth - monoWidth) < 0.01,
    offscreen: offscreenResult
  };
})();
