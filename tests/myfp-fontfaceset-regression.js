// my-fingerprint — FontFaceSet regression
// Scope: src/core/fonts/font-face-set.ts
// Run in normal page DevTools console.
// Run myfp-font-environment-setup.js on this origin first, with font protection disabled.
// Use a fresh same-origin test tab; FS6 calls document.fonts.clear().

(async () => {
  'use strict';

  const fonts = document.fonts;
  const results = [];

  const fontFixture = JSON.parse(localStorage.getItem('__myfp_font_fixture') || 'null');
  if (!fontFixture?.allowedFont || !fontFixture?.blockedFont) {
    throw new Error('Missing font fixture. Run myfp-font-environment-setup.js on this origin with font protection disabled first.');
  }
  const ALLOWED_FONT = fontFixture.allowedFont;
  const BLOCKED_FONT = fontFixture.blockedFont;
  const PREFIX = `__myfp_fs_${Date.now()}_`;
  const emptyWoff2Base64 =
    'd09GMgABAAAAAAHIAAoAAAAABMgAAAF+AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgjoKKD4LBAABNgIkAwQEIAWDLQckGyYEyJ4D7uwQQ3N4OR5Z/PGykGuzrywentba+zO7i5hUmqYrAa80ukkJJqFeDogm8lq16e084xHyQPVmeRwWBa6ldRerIkxchEkypz4kSxb69DdfG+djAr3zQFMcCzsPpA0453kCCS2u8+wv/kIfEP/ubBxLY3mlJZaWl5LjdUERJ7hWkl4SXPF6fFmKNpIqYy568aztyYm+dUioGeLH/RGQRxFmARkZkwCWCYFJilEkSVDX/g8IiIq7LUBCQivaAQVIRdFRdhU79Mj2+WZv80ezAALB323v1vhv7SjA6+XL4ZqOYjE10SqB4JBmnChQcwIAANHFgWpIz9/a6VGA0I4ASaVdgGyCCqDQbgFAaVoKoNJukxBFmzBorCDptA+yVW9QGPQBpYafXRmM/ALk+5P/XxmtROUSh17AFQ8jRblUkaY1T5vGCysmHNLi7ORhNtl6COam856OWg2TfoiFPAFWYXN6u92b3dxtnZ3SnBqvtwwvvd0EdYPCizhEBAAA';
  const dataUrl = `data:font/woff2;base64,${emptyWoff2Base64}`;

  const record = (id, name, checks, details = {}) => {
    const failed = Object.entries(checks)
      .filter(([, value]) => value !== true)
      .map(([key]) => key);

    results.push({
      id,
      name,
      status: failed.length ? 'FAIL' : 'PASS',
      checks,
      failed,
      details
    });
  };

  const makeFace = name =>
    new FontFace(`${PREFIX}${name}`, `local("${ALLOWED_FONT}")`);

  const baselineSize = fonts.size;

  // ============================================================
  // Prepare CSS-connected @font-face
  // ============================================================

  const cssFamily = `${PREFIX}CSS`;
  const style = document.createElement('style');

  style.textContent = `
    @font-face {
      font-family: "${cssFamily}";
      src: url("${dataUrl}") format("woff2");
    }
  `;

  document.head.appendChild(style);

  let cssFace = null;

  try {
    const loaded = await fonts.load(`16px "${cssFamily}"`, 'A');
    cssFace = loaded.find(
      face => face.family.replace(/^["']|["']$/g, '') === cssFamily
    ) ?? null;
  } catch (error) {
    console.error('CSS-connected font loading failed:', error);
  }

  // ============================================================
  // FS1 — add(), size and collection views
  // ============================================================

  const manualFace = makeFace('Manual');
  const enumerate = (name, callback) => {
    try {
      return { value: callback(), error: null };
    } catch (error) {
      return {
        value: null,
        error: { name: error?.name, message: error?.message, stack: error?.stack }
      };
    }
  };

  try {
    const addResult = fonts.add(manualFace);
    const itemsResult = enumerate('iterator', () => [...fonts]);
    const valuesResult = enumerate('values', () => [...fonts.values()]);
    const keysResult = enumerate('keys', () => [...fonts.keys()]);
    const entriesResult = enumerate('entries', () => [...fonts.entries()]);
    const items = itemsResult.value ?? [];
    const values = valuesResult.value ?? [];
    const keys = keysResult.value ?? [];
    const entries = entriesResult.value ?? [];

    record('FS1', 'add() and collection views', {
      cssFaceLoaded: cssFace !== null,
      addReturnsSameSet: addResult === fonts,
      hasManualFace: fonts.has(manualFace),
      hasCSSFace: cssFace !== null && fonts.has(cssFace),
      sizeIncludesBothFaces: fonts.size === baselineSize + 2,
      iteratorCompleted: !itemsResult.error,
      valuesCompleted: !valuesResult.error,
      keysCompleted: !keysResult.error,
      entriesCompleted: !entriesResult.error,
      iteratorHasManualFace: items.includes(manualFace),
      iteratorHasCSSFace: cssFace !== null && items.includes(cssFace),
      valuesHasCSSFace: cssFace !== null && values.includes(cssFace),
      keysHasCSSFace: cssFace !== null && keys.includes(cssFace),
      entriesHasCSSFace: cssFace !== null &&
        entries.some(([k, v]) => k === cssFace && v === cssFace),
      cssFaceComesBeforeManualFace: cssFace !== null &&
        items.indexOf(cssFace) >= 0 &&
        items.indexOf(manualFace) >= 0 &&
        items.indexOf(cssFace) < items.indexOf(manualFace)
    }, {
      baselineSize,
      currentSize: fonts.size,
      iteratorFamilies: items.map(f => f.family),
      enumerationErrors: {
        iterator: itemsResult.error,
        values: valuesResult.error,
        keys: keysResult.error,
        entries: entriesResult.error
      }
    });
  } catch (error) {
    record('FS1', 'add() and collection views', {
      completedWithoutException: false
    }, { error: { name: error?.name, message: error?.message, stack: error?.stack } });
  }

  // ============================================================
  // FS2 — forEach() callback contract
  // ============================================================

  try {
    const callbackThis = { marker: 'myfp-forEach' };

    let manualSeen = false;
    let cssSeen = false;
    let correctSet = true;
    let correctThis = true;
    let correctKeys = true;

    fonts.forEach(function (value, key, set) {
      if (set !== fonts) correctSet = false;

      if (this !== callbackThis) correctThis = false;

      if (key !== value) correctKeys = false;

      if (value === manualFace) manualSeen = true;
      if (value === cssFace) cssSeen = true;

    }, callbackThis);

    record('FS2', 'forEach() callback contract', {
      manualFaceSeen: manualSeen,
      CSSConnectedFaceSeen: cssSeen,
      thirdArgumentIsFontFaceSet: correctSet,
      thisArgPreserved: correctThis,
      keyEqualsValue: correctKeys
    });
  } catch (error) {
    record('FS2', 'forEach() callback contract', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ============================================================
  // FS3 — delete() and has()
  // ============================================================

  try {
    const deleteResult = fonts.delete(manualFace);

    record('FS3', 'delete() and has()', {
      deleteReturnsTrue: deleteResult === true,
      hasAfterDeleteIsFalse: fonts.has(manualFace) === false,
      sizeDecremented: fonts.size === baselineSize + 1,
      cssFaceRemains: cssFace !== null && fonts.has(cssFace),
      cssFaceStillEnumerable: cssFace !== null &&
        [...fonts].includes(cssFace)
    }, {
      currentSize: fonts.size,
      baselineSize
    });
  } catch (error) {
    record('FS3', 'delete() and has()', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ============================================================
  // FS4 — load() must hide blocked placeholders
  // ============================================================

  try {
    const loaded = await fonts.load(`32px "${BLOCKED_FONT}"`, 'A');

    const leaked = loaded.some(face =>
      face.family.trim().toLowerCase() === BLOCKED_FONT.toLowerCase()
    );

    record('FS4', 'load() hides blocked placeholder', {
      returnsArray: Array.isArray(loaded),
      noBlockedPlaceholderReturned: !leaked
    }, {
      returnedFamilies: loaded.map(f => f.family),
      returnedStatuses: loaded.map(f => f.status)
    });
  } catch (error) {
    record('FS4', 'load() hides blocked placeholder', {
      loadResolved: false
    }, { error: String(error.stack || error) });
  }

  // ============================================================
  // FS5 — placeholder absent from public collection APIs
  // ============================================================

  try {
    const isBlocked = face =>
      face.family.trim().toLowerCase() === BLOCKED_FONT.toLowerCase();

    const iteratedResult = enumerate('iterator', () => [...fonts]);
    const valuesResult = enumerate('values', () => [...fonts.values()]);
    const keysResult = enumerate('keys', () => [...fonts.keys()]);
    const entriesResult = enumerate('entries', () => [...fonts.entries()]);
    const iterated = iteratedResult.value ?? [];
    const values = valuesResult.value ?? [];
    const keys = keysResult.value ?? [];
    const entries = entriesResult.value ?? [];

    const forEachFaces = [];
    fonts.forEach(face => forEachFaces.push(face));

    record('FS5', 'placeholder hidden from collection APIs', {
      iteratorCompleted: !iteratedResult.error,
      valuesCompleted: !valuesResult.error,
      keysCompleted: !keysResult.error,
      entriesCompleted: !entriesResult.error,
      absentFromIterator: !iterated.some(isBlocked),
      absentFromValues: !values.some(isBlocked),
      absentFromKeys: !keys.some(isBlocked),
      absentFromEntries: !entries.some(([k, v]) =>
        isBlocked(k) || isBlocked(v)
      ),
      absentFromForEach: !forEachFaces.some(isBlocked)
    }, {
      publicSize: fonts.size,
      visibleFamilies: iterated.map(f => f.family),
      enumerationErrors: {
        iterator: iteratedResult.error,
        values: valuesResult.error,
        keys: keysResult.error,
        entries: entriesResult.error
      }
    });
  } catch (error) {
    record('FS5', 'placeholder hidden from collection APIs', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ============================================================
  // FS6 — clear() must preserve CSS-connected faces
  // ============================================================

  try {
    const clearFace = makeFace('Clear');
    fonts.add(clearFace);

    const clearResult = fonts.clear();

    record('FS6', 'clear() preserves CSS-connected faces', {
      returnsUndefined: clearResult === undefined,
      removesManualFace: fonts.has(clearFace) === false,
      preservesCSSFace: cssFace !== null && fonts.has(cssFace),
      CSSFaceStillEnumerable: cssFace !== null &&
        [...fonts].includes(cssFace),
      sizeEqualsBaselinePlusCSSFace: fonts.size === baselineSize + 1
    }, {
      currentSize: fonts.size,
      baselineSize
    });
  } catch (error) {
    record('FS6', 'clear() preserves CSS-connected faces', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ============================================================
  // FS7 — removing the stylesheet removes its CSS-connected face
  // ============================================================

  try {
    style.remove();

    // Allow stylesheet mutation and font-set updates to propagate.
    await new Promise(resolve =>
      requestAnimationFrame(() =>
        requestAnimationFrame(resolve)
      )
    );

    record('FS7', 'removed CSS rule leaves FontFaceSet', {
      CSSFaceRemovedFromHas: cssFace !== null &&
        fonts.has(cssFace) === false,
      CSSFaceRemovedFromIterator: cssFace !== null &&
        ![...fonts].includes(cssFace)
    }, {
      cssFaceFamily: cssFace?.family,
      currentSize: fonts.size
    });
  } catch (error) {
    record('FS7', 'removed CSS rule leaves FontFaceSet', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ============================================================
  // FS8 — iterators remain live after creation
  // ============================================================

  try {
    const iterator = fonts.values();
    const lateFace = new FontFace(PREFIX + 'LateIterator', 'url("' + dataUrl + '")');
    fonts.add(lateFace);
    const seen = Array.from(iterator);

    record('FS8', 'values() iterator remains live', {
      includesFaceAddedAfterIteratorCreation: seen.includes(lateFace)
    });

    fonts.delete(lateFace);
  } catch (error) {
    record('FS8', 'values() iterator remains live', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }

  // ============================================================
  // FS9 — add() returns the actual receiver
  // ============================================================

  try {
    if (typeof FontFaceSet !== 'function') {
      record('FS9', 'add() returns its receiver', {
        constructorSupported: false
      });
    } else {
      const otherSet = new FontFaceSet([]);
      const face = new FontFace(PREFIX + 'OtherSet', 'url("' + dataUrl + '")');
      const result = otherSet.add(face);
      record('FS9', 'add() returns its receiver', {
        constructorSupported: true,
        addReturnsReceiver: result === otherSet
      });
      otherSet.delete(face);
    }
  } catch (error) {
    record('FS9', 'add() returns its receiver', {
      completedWithoutException: false
    }, { error: String(error.stack || error) });
  }
  // ============================================================
  // Summary
  // ============================================================

  const summary = {
    suite: 'FontFaceSet',
    total: results.length,
    passed: results.filter(r => r.status === 'PASS').length,
    failed: results.filter(r => r.status === 'FAIL').length,
    browser: navigator.userAgent
  };

  console.group('[my-fingerprint] FontFaceSet regression');
  console.table(results.map(r => ({
    id: r.id,
    name: r.name,
    status: r.status,
    failed: r.failed.join(', ')
  })));
  console.log('Summary:', summary);
  console.log('Detailed results:', results);
  console.groupEnd();

  return { summary, results };
})();
