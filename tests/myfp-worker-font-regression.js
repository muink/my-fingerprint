// my-fingerprint — Worker FontFace / FontFaceSet regression
// Run in the page DevTools console with font spoofing enabled.
// Run myfp-font-environment-setup.js on this origin first, with font protection disabled.
// The fixture's allowedFont must be allowlisted; blockedFont must be supported but not allowlisted.

(async () => {
  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const ALLOWED_FONT = fontFixture.allowedFont;
  const BLOCKED_FONT = fontFixture.blockedFont;

  const source = `
    self.onmessage = async () => {
      const baseline = self.fonts.size;
      const blocked = new FontFace('__myfp_worker_blocked__', 'local("${BLOCKED_FONT}")');
      self.fonts.add(blocked);

      let blockedLoad = 'resolved';
      try { await blocked.load(); } catch { blockedLoad = 'rejected'; }

      const allowed = new FontFace('__myfp_worker_allowed__', 'local("${ALLOWED_FONT}")');
      let allowedLoad = 'rejected';
      try { await allowed.load(); allowedLoad = 'loaded'; } catch { }
      self.fonts.add(allowed);

      const visibleBlockedPlaceholder = [...self.fonts].some(face =>
        face.family.toLowerCase() === '${BLOCKED_FONT.toLowerCase()}'
      );

      let offscreenCanvasFiltered = null;
      if (typeof OffscreenCanvas === 'function') {
        const context = new OffscreenCanvas(100, 100).getContext('2d');
        if (context) {
          context.font = '12pt "${BLOCKED_FONT}"';
          const blockedWidth = context.measureText('iiii WWWW 012345').width;
          context.font = '12pt sans-serif';
          const fallbackWidth = context.measureText('iiii WWWW 012345').width;
          offscreenCanvasFiltered = Math.abs(blockedWidth - fallbackWidth) < 0.01;
        }
      }

      const sizeIncludesManualFace = self.fonts.size === baseline + 2;
      const manualBlockedPresentBeforeClear = self.fonts.has(blocked);
      const manualAllowedPresentBeforeClear = self.fonts.has(allowed);
      const addReturnsSameSet = self.fonts.add(blocked) === self.fonts;
      self.fonts.clear();

      const clearChecks = {
        manualBlockedRemoved: !self.fonts.has(blocked),
        manualAllowedRemoved: !self.fonts.has(allowed),
        publicSizeRestored: self.fonts.size === baseline,
        noPlaceholderLeak: ![...self.fonts].some(
          face => face.family.toLowerCase() === '${BLOCKED_FONT.toLowerCase()}'
        )
      };
      const clearRemovesManualFaces =
        clearChecks.manualBlockedRemoved &&
        clearChecks.manualAllowedRemoved &&
        clearChecks.publicSizeRestored &&
        clearChecks.noPlaceholderLeak;

      self.postMessage({
        offscreenCanvasFiltered,
        clearRemovesManualFaces,
        clearChecks,
        manualBlockedPresentBeforeClear,
        manualAllowedPresentBeforeClear,
        hasFontFace: typeof FontFace === 'function',
        hasFontFaceSet: !!self.fonts,
        addReturnsSameSet,
        blockedLoadRejected: blockedLoad === 'rejected',
        allowedLocalLoads: allowedLoad === 'loaded',
        placeholderHidden: !visibleBlockedPlaceholder,
        sizeIncludesManualFace
      });
    };
  `;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(url);
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Worker font test timed out')), 8000);
    worker.onmessage = event => { clearTimeout(timer); resolve(event.data); };
    worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)); };
    worker.postMessage(null);
  }).finally(() => {
    worker.terminate();
    URL.revokeObjectURL(url);
  });

  console.group('[my-fingerprint] Worker font regression');
  console.table(Object.entries(result).map(([test, pass]) => ({
    test, result: typeof pass === 'boolean' ? (pass ? 'PASS' : 'FAIL') : pass
  })));
  console.log(result);
  console.groupEnd();
  return result;
})();
