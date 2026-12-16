/*
 * my-fingerprint: canvas.ts regression checks
 * Run this whole file in the DevTools console of a page where my-fingerprint is enabled.
 *
 * Preconditions:
 *   - My Fingerprint is enabled and window.my_fingerprint?.hooked === true.
 *   - Font spoofing is enabled (fp.other.font is not the default mode).
 *   - Georgia is in action.fonts.allowlist.
 *   - Microsoft Sans Serif is in action.fonts.supported and is NOT in the allowlist.
 *   - Reload the page after changing the extension configuration.
 *
 * The probe family must NOT be in the configured font allowlist.
 * This script creates a temporary off-screen test root and removes it after the run.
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

  return {
    generic,
    allowed,
    blocked,
    allowedDiffersFromGeneric:
      Math.abs(allowed.width - generic.width) > 0.01,
    blockedMatchesGeneric:
      Math.abs(blocked.width - generic.width) < 0.01
  };
})();
