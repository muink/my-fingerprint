import { base64ToUint8Array } from '@/utils/array';

import type { FingerprintContext } from '../core';

/**
 * Hide internal placeholder faces while preserving the browser's native FontFaceSet
 * collection, including CSS-connected @font-face objects and their document order.
 */
export function installFontFaceSet(ctx: FingerprintContext, blocklist: string[]) {
  const { win, worker, useProxy, useGetterProxy, newProxy } = ctx;
  const global = win ?? worker;
  if (!global) return;

  const scope = global as any;
  // Window exposes the set as document.fonts; workers expose self.fonts.
  const fonts = (win?.document.fonts ?? worker?.fonts) as FontFaceSet | undefined;
  const FontFaceCtor = scope.FontFace as typeof FontFace | undefined;
  const proto = scope.FontFaceSet?.prototype ?? (fonts && Object.getPrototypeOf(fonts));
  if (!fonts || !FontFaceCtor || !proto) return;

  // Capture native methods before installing any proxies.
  const nativeHas = proto.has;
  const nativeAdd = proto.add;
  const nativeDelete = proto.delete;
  const nativeForEach = proto.forEach;

  // Synthetic faces remain registered natively but are hidden from page-facing APIs.
  const hiddenFaces = new WeakSet<FontFace>();
  const placeholderFaces: FontFace[] = [];

  const emptyWoff2Base64 = "d09GMgABAAAAAAHIAAoAAAAABMgAAAF+AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAgjoKKD4LBAABNgIkAwQEIAWDLQckGyYEyJ4D7uwQQ3N4OR5Z/PGykGuzrywentba+zO7i5hUmqYrAa80ukkJJqFeDogm8lq16e084xHyQPVmeRwWBa6ldRerIkxchEkypz4kSxb69DdfG+djAr3zQFMcCzsPpA0453kCCS2u8+wv/kIfEP/ubBxLY3mlJZaWl5LjdUERJ7hWkl4SXPF6fFmKNpIqYy568aztyYm+dUioGeLH/RGQRxFmARkZkwCWCYFJilEkSVDX/g8IiIq7LUBCQivaAQVIRdFRdhU79Mj2+WZv80ezAALB323v1vhv7SjA6+XL4ZqOYjE10SqB4JBmnChQcwIAANHFgWpIz9/a6VGA0I4ASaVdgGyCCqDQbgFAaVoKoNJukxBFmzBorCDptA+yVW9QGPQBpYafXRmM/ALk+5P/XxmtROUSh17AFQ8jRblUkaY1T5vGCysmHNLi7ORhNtl6COam856OWg2TfoiFPAFWYXN6u92b3dxtnZ3SnBqvtwwvvd0EdYPCizhEBAAA";
  const emptyWoff2 = base64ToUint8Array(emptyWoff2Base64);

  // Register internal placeholders before wrapping FontFaceSet methods.
  for (const family of blocklist) {
    const face = new FontFaceCtor(family, emptyWoff2);

    fonts.add(face);
    hiddenFaces.add(face);
    placeholderFaces.push(face);
  }

  useProxy(proto, 'clear', {
    apply(target, thisArg: FontFaceSet, args) {
      const result = Reflect.apply(target, thisArg, args);

      // Native clear() removes every non-CSS-connected face and preserves CSS faces.
      // Restore our placeholders only on the FontFaceSet where they were registered.
      if (thisArg === fonts) {
        for (const face of placeholderFaces) {
          Reflect.apply(nativeAdd, thisArg, [face]);
        }
      }

      return result;
    }
  });

  useProxy(proto, ['add', 'delete', 'has'], (key) => ({
    apply(target, thisArg, args) {
      if (key === 'add') {
        Reflect.apply(target, thisArg, args);
        return fonts;
      }

      if (key === 'delete') {
        const face = args[0] as FontFace;

        // Validate receiver and argument before applying the hidden-face rule.
        Reflect.apply(nativeHas, thisArg, [face]);
        if (hiddenFaces.has(face)) return false;

        return Reflect.apply(target, thisArg, args);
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

  // Resolve each method's actual owner because Firefox may expose setlike methods
  // on a different prototype (or directly on the FontFaceSet instance).
  const makeIterator = (items: any[]) => {
    let index = 0;
    return {
      next() {
        return index < items.length
          ? { value: items[index++], done: false as const }
          : { value: undefined, done: true as const };
      },
      [Symbol.iterator]() {
        return this;
      },
    };
  };

  for (const key of [Symbol.iterator, 'entries', 'keys', 'values'] as const) {
    let owner: any = fonts;
    while (owner && !Object.prototype.hasOwnProperty.call(owner, key)) {
      owner = Object.getPrototypeOf(owner);
    }

    const descriptor = owner && Object.getOwnPropertyDescriptor(owner, key);
    if (!descriptor || typeof descriptor.value !== 'function') continue;

    Object.defineProperty(owner, key, {
      ...descriptor,
      value: newProxy(descriptor.value, {
        apply(_target, thisArg) {
          const items: any[] = [];
          Reflect.apply(nativeForEach, thisArg, [
            (face: FontFace) => {
              if (!hiddenFaces.has(face)) {
                items.push(key === 'entries' ? [face, face] : face);
              }
            }
          ]);
          return makeIterator(items);
        },
      }),
    });
  }

  useGetterProxy(proto, 'size', () => ({
    apply(_target, thisArg) {
      let size = 0;
      Reflect.apply(nativeForEach, thisArg, [
        (face: FontFace) => {
          if (!hiddenFaces.has(face)) size++;
        }
      ]);
      return size;
    }
  }));
}
