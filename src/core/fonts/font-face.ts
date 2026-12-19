import { notify } from '../utils';
import type { FingerprintContext } from '../core';
import { filterLocalFontSources } from './css-parser';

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
        if (typeof source === 'string') {
          const filteredSource = filterLocalFontSources(source, allowSet);
          if (filteredSource !== source) {
            notify('strong.fonts');
            args[1] = filteredSource;
          }
        }
        return Reflect.construct(target, args, newTarget)
      },
    })
  }
}
