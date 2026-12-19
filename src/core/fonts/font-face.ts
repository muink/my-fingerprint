import { notify } from '../utils';
import type { FingerprintContext } from '../core';
import { splitCssList, stripCssComments } from './css-parser';

/**
 * Intercept FontFace construction and replace disallowed local() sources with local("").
 * Embedded/data sources are left unchanged because they do not query installed system fonts.
 */
export function installFontFace(ctx: FingerprintContext, allowSet: Set<string>) {
  const { win, worker, useProxy } = ctx;
  const global = win ?? worker;
  /* FontFace */
  if (global) {
    useProxy(global as any, 'FontFace' as any, {
      construct: (target, args: ConstructorParameters<typeof FontFace>, newTarget) => {
        const source = args[1];
        const localRegex = /local\(/i;
        if (typeof source === 'string') {
          const normalizedSource = stripCssComments(source);
          if (localRegex.test(normalizedSource)) {
            notify('strong.fonts')

            const parts = splitCssList(normalizedSource);
            const keept = parts.filter(part => {
              const m = /^local\(\s*(['"]?)(.+?)\1\s*\)$/i.exec(part);
              if (!m) return true; // keep non-local sources (url, etc.)
              const name = m[2].trim().toLowerCase();
              return allowSet.has(name);
            });

            args[1] = keept.length > 0 ? keept.join(', ') : 'local("")';
          }
        }
        return Reflect.construct(target, args, newTarget)
      },
    })
  }
}
