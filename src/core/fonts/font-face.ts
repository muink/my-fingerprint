import { notify } from '../utils';
import type { FingerprintContext } from '../core';

/** installFontFace */
export function installFontFace(ctx: FingerprintContext, allowSet: Set<string>) {
  const { win, worker, useProxy, useSetterProxy, useGetterProxy } = ctx;
  /* FontFace */
  if (win) {
    useProxy(win, 'FontFace', {
      construct: (target, args: ConstructorParameters<typeof FontFace>, newTarget) => {
        const source = args[1];
        const localRegex = /local\(/i;
        if (typeof source === 'string' && localRegex.test(source)) {
          notify('strong.fonts')

          // Encode commas inside quotes to placeholder
          const PLACEHOLDER = '\x00';
          const encoded = source.replace(/(["'])((?:\\.|(?!\1).)*)\1/gs, (m) => m.replace(/,/g, PLACEHOLDER));
          // Split and restore
          const parts = encoded.split(',').map(s => s.trim().replace(new RegExp(PLACEHOLDER, 'g'), ','));

          const keept = parts.filter(part => {
            const m = /^local\(\s*(['"]?)(.+?)\1\s*\)$/i.exec(part);
            if (!m) return true; // keep non-local sources (url, etc.)
            const name = m[2].trim().toLowerCase();
            return allowSet.has(name);
          });

          args[1] = keept.length > 0 ? keept.join(', ') : 'local("")';
        }
        return Reflect.construct(target, args, newTarget)
      },
    })
  }
}
