import { base64ToUint8Array } from '@/utils/array';

import type { FingerprintContext } from '../core';

/**
 * Mask FontFaceSet collection APIs and register empty local faces for blocked system fonts.
 * Keep the synthetic collection separate from the browser's native set to hide placeholders.
 */
export function installFontFaceSet(ctx: FingerprintContext, blocklist: string[]) {
  const { win, useProxy, useGetterProxy } = ctx;

  if (!win) return;

  const proto = win.FontFaceSet.prototype;
  const nativeHas = proto.has;
  const nativeDelete = proto.delete;
  const nativeSizeGetter = Object.getOwnPropertyDescriptor(proto, 'size')?.get;

  // The page-visible collection only contains faces explicitly added by page code.
  const ffs = new Set<FontFace>();

  // Synthetic faces must remain in the native set to mask blocked system fonts,
  // but must never become visible through the public FontFaceSet APIs.
  const hiddenFaces = new WeakSet<FontFace>();

  const assertFontFaceSetReceiver = (receiver: unknown) => {
    // Use the original native getter for the platform's Web IDL brand check.
    if (nativeSizeGetter) {
      Reflect.apply(nativeSizeGetter, receiver, []);
    }
  };

  const emptyWoff2Base64 = "d09GMgABAAAAAAHIAAoAAAAABMgAAAF+AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgjoKKD4LBAABNgIkAwQEIAWDLQckGyYEyJ4D7uwQQ3N4OR5Z/PGykGuzrywentba+zO7i5hUmqYrAa80ukkJJqFeDogm8lq16e084xHyQPVmeRwWBa6ldRerIkxchEkypz4kSxb69DdfG+djAr3zQFMcCzsPpA0453kCCS2u8+wv/kIfEP/ubBxLY3mlJZaWl5LjdUERJ7hWkl4SXPF6fFmKNpIqYy568aztyYm+dUioGeLH/RGQRxFmARkZkwCWCYFJilEkSVDX/g8IiIq7LUBCQivaAQVIRdFRdhU79Mj2+WZv80ezAALB323v1vhv7SjA6+XL4ZqOYjE10SqB4JBmnChQcwIAANHFgWpIz9/a6VGA0I4ASaVdgGyCCqDQbgFAaVoKoNJukxBFmzBorCDptA+yVW9QGPQBpYafXRmM/ALk+5P/XxmtROUSh17AFQ8jRblUkaY1T5vGCysmHNLi7ORhNtl6COam856OWg2TfoiFPAFWYXN6u92b3dxtnZ3SnBqvtwwvvd0EdYPCizhEBAAA";
  const emptyWoff2 = base64ToUint8Array(emptyWoff2Base64);

  // Register placeholders before patching the public collection methods.
  for (const family of blocklist) {
    const face = new win.FontFace(family, emptyWoff2);

    win.document.fonts.add(face);
    hiddenFaces.add(face);
  }

  useProxy(proto, 'clear', {
    apply(_target: Function, thisArg: FontFaceSet) {
      assertFontFaceSetReceiver(thisArg);

      // Delete only page-added faces. Synthetic placeholders must remain registered.
      for (const face of ffs) {
        Reflect.apply(nativeDelete, thisArg, [face]);
      }

      return ffs.clear();
    }
  });

  useProxy(proto, ['add', 'delete', 'has'], (key) => ({
    apply(target, thisArg, args) {
      if (key === 'add') {
        const face = args[0] as FontFace;
        Reflect.apply(target, thisArg, args);

        // Never expose an internal placeholder, even if it is passed back to add().
        if (!hiddenFaces.has(face)) {
          ffs.add(face);
        }

        // The specification requires add() to return the FontFaceSet itself.
        return thisArg;
      }

      if (key === 'delete') {
        const face = args[0] as FontFace;

        // Validate the receiver before applying the hidden-face rule.
        Reflect.apply(nativeHas, thisArg, [face]);
        if (hiddenFaces.has(face)) return false;

        const result = Reflect.apply(target, thisArg, args);
        ffs.delete(face);
        return result;
      }

      const result = Reflect.apply(target, thisArg, args);
      return hiddenFaces.has(args[0]) ? false : result;
    },
  }));

  // Filter native load() results so callers cannot obtain a reference to a placeholder.
  useProxy(proto, 'load', {
    apply(target, thisArg, args) {
      const promise = Reflect.apply(target, thisArg, args) as Promise<FontFace[]>;
      return promise.then(faces => faces.filter(face => !hiddenFaces.has(face)));
    }
  });

  // FontFaceSet.forEach(callback, thisArg) must pass the actual FontFaceSet
  // as callback argument #3, not the internal Set used for bookkeeping.
  useProxy(proto, 'forEach', {
    apply(target, thisArg, args) {
      const callback = args[0];
      if (typeof callback !== 'function') {
        // Preserve the native TypeError and native receiver validation behavior.
        return Reflect.apply(target, thisArg, args);
      }

      const callbackThisArg = args[1];
      return Reflect.apply(target, thisArg, [
        (face: FontFace) => {
          if (ffs.has(face)) {
            Reflect.apply(callback, callbackThisArg, [face, face, thisArg]);
          }
        }
      ]);
    }
  });

  useProxy(proto, [
    Symbol.iterator, 'entries', 'keys', 'values',
  ], (key) => ({
    apply(_target, thisArg, args) {
      assertFontFaceSetReceiver(thisArg);
      return Reflect.apply(ffs[key] as (...values: any[]) => any, ffs, args);
    },
  }));

  useGetterProxy(proto, 'size', (key) => ({
    apply(_target, thisArg) {
      assertFontFaceSetReceiver(thisArg);
      return Reflect.get(ffs, key);
    }
  }));
}
