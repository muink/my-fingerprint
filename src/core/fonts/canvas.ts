import { notify } from '../utils';
import { splitCssList } from './css-parser';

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
    const genericFamilies = new Set([
      'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy',
      'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace',
      'ui-rounded', 'math', 'emoji', 'fangsong',
    ]);

    function parseFontString(fontStr: string) {
      const match = fontStr.match(/^(.*?\b(?:(?:\d+(?:\.\d+)?|\.\d+)(?:px|pt|pc|in|cm|mm|q|em|rem|ex|ch|vw|vh|vmin|vmax)|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|larger|smaller)(?:\s*\/\s*(?:normal|(?:\d+(?:\.\d+)?|\.\d+)(?:%|[a-z]+)?))?\s+)(.+)$/i);
      if (!match) {
        return { prefix: "", families: [] };
      }

      const prefix = match[1].trim();
      const familyPart = match[2];

      const families = splitCssList(familyPart)
        .map(f => f.trim().replace(/^['"]+|['"]+$/g, ""));

      return { prefix, families };
    }

    [
      worker?.OffscreenCanvasRenderingContext2D,
      win?.OffscreenCanvasRenderingContext2D,
      win?.CanvasRenderingContext2D,
    ].forEach((intf) => {
      if (!intf) return;

      useSetterProxy(intf.prototype, 'font', (key, setter) => ({
        apply(target, thisArg: CanvasRenderingContext2D, args) {
          notify('strong.fonts')
          const font = args[0]
          if (font) {
            const { prefix, families } = parseFontString(font);
            if (families.length === 0) return setter.call(thisArg, font);
            const fs = families.filter(f => genericFamilies.has(f.toLowerCase()) || allowSet.has(f.toLowerCase()) || webFontFamilies.has(f.toLowerCase()));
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
