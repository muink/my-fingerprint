import { notify } from '../utils';

import type { FingerprintContext } from '../core';

/**
 * Filter Canvas 2D and OffscreenCanvas font assignments while preserving the page-visible value.
 * The original string is stored per context so reads do not reveal the sanitized fallback.
 */
export function installFontCanvas(ctx: FingerprintContext, allowSet: Set<string>, webFontFamilies = new Set<string>()) {
  const { win, worker, useSetterProxy, useGetterProxy } = ctx;
  /* Canvas 2d */
  if (worker || win) {
    const fontSymbol = Symbol('font');

    function parseFontString(fontStr: string) {
      const match = fontStr.match(/^(.*?\d+px(?:\/\d+)?\s+)(.+)$/);
      if (!match) {
        return { prefix: "", families: [] };
      }

      const prefix = match[1].trim();
      const familyPart = match[2];

      const families = familyPart
        .split(",")
        .map(f => f.trim().replace(/^['"]+|['"]+$/g, ""));

      return { prefix, families };
    }

    [
      worker?.OffscreenCanvasRenderingContext2D,
      win?.CanvasRenderingContext2D,
    ].forEach((intf) => {
      if (!intf) return;

      useSetterProxy(intf.prototype, 'font', (key, setter) => ({
        apply(target, thisArg: CanvasRenderingContext2D, args) {
          notify('strong.fonts')
          const font = args[0]
          if (font) {
            const { prefix, families } = parseFontString(font);
            const fs = families.filter(f => allowSet.has(f.toLowerCase()) || webFontFamilies.has(f.toLowerCase()));
            if (fs.length === 0) {
              fs.push('sans-serif')
            }
            args[0] = `${prefix} ${fs.map(f => `"${f}"`).join(',')}`;
            (thisArg as any)[fontSymbol] = font;
          }
          return setter.call(thisArg, args[0])
        }
      }))

      useGetterProxy(intf.prototype, 'font', (key, getter) => ({
        apply(target, thisArg: CanvasRenderingContext2D, args) {
          notify('strong.fonts')
          const font = (thisArg as any)[fontSymbol]
          if (font) {
            return font
          }
          return getter.call(thisArg)
        }
      }))
    })
  }
}
