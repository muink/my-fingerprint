import { base64ToUint8Array } from '@/utils/array';

import type { FingerprintContext } from '../core';

/**
 * Hide internal placeholder faces while preserving the browser's native FontFaceSet
 * collection, including CSS-connected @font-face objects and their document order.
 */
export function installFontFaceSet(ctx: FingerprintContext, blocklist: string[]) {
  const { win, useProxy, useGetterProxy } = ctx;

  if (!win) return;

  const proto = win.FontFaceSet.prototype;

  // Capture native methods before installing any proxies.
  const nativeHas = proto.has;
  const nativeDelete = proto.delete;
  const nativeValues = proto.values;
  const nativeForEach = proto.forEach;
  const nativeSizeGetter = Object.getOwnPropertyDescriptor(proto, 'size')?.get;

  // Only manually-added page FontFace objects are tracked here.
  // CSS-connected faces are managed by the browser and must remain in its collection.
  const pageFaces = new Set<FontFace>();

  // Synthetic faces remain registered natively but are hidden from page-facing APIs.
  const hiddenFaces = new WeakSet<FontFace>();

  const assertFontFaceSetReceiver = (receiver: unknown) => {
    if (nativeSizeGetter) {
      Reflect.apply(nativeSizeGetter, receiver, []);
    }
  };

  const emptyWoff2Base64 = "d09GMgABAAAAAAHIAAoAAAAABMgAAAF+AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgjoKKD4LBAABNgIkAwQEIAWDLQckGyYEyJ4D7uwQQ3N4OR5Z/PGykGuzrywentba+zO7i5hUmqYrAa80ukkJJqFeDogm8lq16e084xHyQPVmeRwWBa6ldRerIkxchEkypz4kSxb69DdfG+djAr3zQFMcCzsPpA0453kCCS2u8+wv/kIfEP/ubBxLY3mlJZaWl5LjdUERJ7hWkl4SXPF6fFmKNpIqYy568aztyYm+dUioGeLH/RGQRxFmARkZkwCWCYFJilEkSVDX/g8IiIq7LUBCQivaAQVIRdFRdhU79Mj2+WZv80ezAALB323v1vhv7SjA6+XL4ZqOYjE10SqB4JBmnChQcwIAANHFgWpIz9/a6VGA0I4ASaVdgGyCCqDQbgFAaVoKoNJukxBFmzBorCDptA+yVW9QGPQBpYafXRmM/ALk+5P/XxmtROUSh17AFQ8jRblUkaY1T5vGCysmHNLi7ORhNtl6COam856OWg2TfoiFPAFWYXN6u92b3dxtnZ3SnBqvtwwvvd0EdYPCizhEBAAA";
  const emptyWoff2 = base64ToUint8Array(emptyWoff2Base64);

  // Register internal placeholders before wrapping FontFaceSet methods.
  for (const family of blocklist) {
    const face = new win.FontFace(family, emptyWoff2);

    win.document.fonts.add(face);
    hiddenFaces.add(face);
  }

  useProxy(proto, 'clear', {
    apply(_target: Function, thisArg: FontFaceSet) {
      assertFontFaceSetReceiver(thisArg);

      // Remove only page-added faces; native CSS-connected faces and our placeholders stay.
      for (const face of pageFaces) {
        Reflect.apply(nativeDelete, thisArg, [face]);
      }

      pageFaces.clear();
      return undefined;
    }
  });

  useProxy(proto, ['add', 'delete', 'has'], (key) => ({
    apply(target, thisArg, args) {
      if (key === 'add') {
        const face = args[0] as FontFace;
        const alreadyPresent = Reflect.apply(nativeHas, thisArg, [face]);

        Reflect.apply(target, thisArg, args);

        // A CSS-connected face is already present and must not be tracked as page-added.
        // Hidden placeholders also remain outside the page-visible collection.
        if (!alreadyPresent && !hiddenFaces.has(face)) {
          pageFaces.add(face);
        }

        return thisArg;
      }

      if (key === 'delete') {
        const face = args[0] as FontFace;

        // Validate receiver and argument before applying the hidden-face rule.
        Reflect.apply(nativeHas, thisArg, [face]);
        if (hiddenFaces.has(face)) return false;

        const result = Reflect.apply(target, thisArg, args);
        pageFaces.delete(face);
        return result;
      }

      const result = Reflect.apply(target, thisArg, args);
      return hiddenFaces.has(args[0]) ? false : result;
    },
  }));

  // Never expose internal placeholders through document.fonts.load().
  useProxy(proto, 'load', {
    apply(target, thisArg, args) {
      const promise = Reflect.apply(target, thisArg, args) as Promise<FontFace[]>;
      return promise.then(faces => faces.filter(face => !hiddenFaces.has(face)));
    }
  });

  // Keep native iteration order: CSS-connected faces first, then page-added faces.
  // Filter only the extension's own synthetic placeholders.
  useProxy(proto, 'forEach', {
    apply(target, thisArg, args) {
      const callback = args[0];
      if (typeof callback !== 'function') {
        return Reflect.apply(target, thisArg, args);
      }

      const callbackThisArg = args[1];
      return Reflect.apply(nativeForEach, thisArg, [
        (face: FontFace, key: FontFace, set: FontFaceSet) => {
          if (!hiddenFaces.has(face)) {
            Reflect.apply(callback, callbackThisArg, [face, key, set]);
          }
        }
      ]);
    }
  });

  useProxy(proto, [
    Symbol.iterator, 'entries', 'keys', 'values',
  ], (key) => ({
    apply(target, thisArg, args) {
      const iterator = Reflect.apply(target, thisArg, args) as IterableIterator<any>;

      if (key === 'entries') {
        return (function* () {
          let step = iterator.next();
          while (!step.done) {
            const entry = step.value;
            if (!hiddenFaces.has(entry[0])) {
              yield entry;
            }
            step = iterator.next();
          }
        })();
      }

      return (function* () {
        let step = iterator.next();
        while (!step.done) {
          const face = step.value;
          if (!hiddenFaces.has(face)) {
            yield face;
          }
          step = iterator.next();
        }
      })();
    },
  }));

  useGetterProxy(proto, 'size', () => ({
    apply(_target, thisArg) {
      assertFontFaceSetReceiver(thisArg);

      let size = 0;
      const iterator = Reflect.apply(nativeValues, thisArg, []) as IterableIterator<FontFace>;
      let step = iterator.next();
      while (!step.done) {
        if (!hiddenFaces.has(step.value)) size++;
        step = iterator.next();
      }

      return size;
    }
  }));
}
