import { notify } from '../utils';
import { splitCssList, stripCssComments } from './css-parser';

import type { FingerprintContext } from '../core';

/**
 * Filter system-font family names at CSS declaration, CSSOM and DOM insertion boundaries.
 * Stylesheet traversal also covers linked sheets, constructed sheets and open ShadowRoots.
 */
export function installFontCss(ctx: FingerprintContext, allowSet: Set<string>): Set<string> {
  const { win, newProxy, useProxy, useSetterProxy, useGetterProxy } = ctx;
  const webFontFamilies = new Set<string>();
  const originalFontFamilies = new WeakMap<CSSStyleDeclaration, string>();
  const originalSvgFontFamilies = new WeakMap<Element, string>();
  const trackedSvgFontElements = new Set<WeakRef<Element>>();
  const trackedSvgFontElementRefs = new WeakMap<Element, WeakRef<Element>>();
  const filteringSvgFontAttributes = new WeakSet<Element>();
  const originalHtmlFontFaces = new WeakMap<Element, string>();
  const trackedHtmlFontElements = new Set<WeakRef<Element>>();
  const trackedHtmlFontElementRefs = new WeakMap<Element, WeakRef<Element>>();
  const filteringHtmlFontAttributes = new WeakSet<Element>();
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const htmlNamespace = 'http://www.w3.org/1999/xhtml';
  const trackedFontStyles = new Set<CSSStyleDeclaration>();
  const filteringFontStyles = new WeakSet<CSSStyleDeclaration>();
  let refreshingFontStyles = false;
  let rebuildWebFontRegistry = () => {};

  const rememberTrackedElement = (
    element: Element,
    tracked: Set<WeakRef<Element>>,
    references: WeakMap<Element, WeakRef<Element>>
  ) => {
    if (references.has(element)) return;
    const reference = new WeakRef(element);
    references.set(element, reference);
    tracked.add(reference);
  };

  const forgetTrackedElement = (
    element: Element,
    tracked: Set<WeakRef<Element>>,
    references: WeakMap<Element, WeakRef<Element>>
  ) => {
    const reference = references.get(element);
    if (reference) tracked.delete(reference);
    references.delete(element);
  };

  const rememberFontStyle = (style: CSSStyleDeclaration, value: string) => {
    originalFontFamilies.set(style, value);
    trackedFontStyles.add(style);
  };

  /* DOM font metrics */
  if (win?.CSSStyleDeclaration) {
    const genericFamilies = new Set([
      'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy',
      'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace',
      'ui-rounded', 'math', 'emoji', 'fangsong',
    ]);
    const cssWideKeywords = new Set([
      'inherit', 'initial', 'unset', 'revert', 'revert-layer',
    ]);
    const animationFontStyle = win.document.createElement('span').style;

    // Web fonts declared by the page are not installed system fonts and must
    // remain usable even when their family names are absent from the allowlist.

    const normalizeFamilyName = (value: string) => value
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2')
      .trim()
      .toLowerCase();

    const splitFontFamilies = splitCssList;
    const splitCssSources = splitCssList;

    function filterFontFamilies(value: string) {
      const trimmed = value.trim();
      if (!trimmed || cssWideKeywords.has(trimmed.toLowerCase())) {
        return value;
      }

      const families = splitFontFamilies(value);
      const filtered = families.filter((family) => {
        if (!family) return false;

        // CSS variables are opaque here and may resolve to blocked system fonts.
        if (/^var\(/i.test(family)) return false;

        const quoted = /^(['"]).*\1$/.test(family);
        const name = normalizeFamilyName(family);

        return (
          (!quoted && genericFamilies.has(name)) ||
          allowSet.has(name) ||
          webFontFamilies.has(name)
        );
      });

      const result = filtered.length > 0 ? filtered.join(', ') : 'sans-serif';
      if (result !== value) notify('strong.fonts');
      return result;
    }

    // CSSOM may normalize quoted family names after parsing. Filter raw declarations
    // before CSSStyleRule insertion so quoted generic names retain their meaning.
    const filterDeclarationBlock = (block: string): string => {
      const filterDeclaration = (declaration: string) => {
        let quote = '';
        let escaped = false;
        let comment = false;
        let colon = -1;

        for (let i = 0; i < declaration.length; i++) {
          const char = declaration[i];
          if (comment) {
            if (char === '*' && declaration[i + 1] === '/') {
              comment = false;
              i++;
            }
          } else if (escaped) {
            escaped = false;
          } else if (char === '\\') {
            escaped = true;
          } else if (quote) {
            if (char === quote) quote = '';
          } else if (char === '/' && declaration[i + 1] === '*') {
            comment = true;
            i++;
          } else if (char === '"' || char === "'") {
            quote = char;
          } else if (char === ':') {
            colon = i;
            break;
          }
        }

        if (
          colon < 0 ||
          stripCssComments(declaration.slice(0, colon)).trim().toLowerCase() !== 'font-family'
        ) {
          return declaration;
        }

        const rawValue = declaration.slice(colon + 1);
        const important = /(\s*!important\s*)$/i.exec(rawValue);
        const value = important ? rawValue.slice(0, important.index) : rawValue;
        return declaration.slice(0, colon + 1) +
          filterFontFamilies(value) +
          (important?.[0] ?? '');
      };

      let output = '';
      let start = 0;
      let quote = '';
      let escaped = false;
      let comment = false;
      let parentheses = 0;
      let brackets = 0;
      let braces = 0;

      for (let i = 0; i < block.length; i++) {
        const char = block[i];
        if (comment) {
          if (char === '*' && block[i + 1] === '/') {
            comment = false;
            i++;
          }
        } else if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (quote) {
          if (char === quote) quote = '';
        } else if (char === '/' && block[i + 1] === '*') {
          comment = true;
          i++;
        } else if (char === '"' || char === "'") {
          quote = char;
        } else if (char === '(') {
          parentheses++;
        } else if (char === ')') {
          parentheses = Math.max(0, parentheses - 1);
        } else if (char === '[') {
          brackets++;
        } else if (char === ']') {
          brackets = Math.max(0, brackets - 1);
        } else if (char === '{') {
          braces++;
        } else if (char === '}') {
          braces = Math.max(0, braces - 1);
        } else if (char === ';' && parentheses === 0 && brackets === 0 && braces === 0) {
          output += filterDeclaration(block.slice(start, i)) + ';';
          start = i + 1;
        }
      }

      return output + filterDeclaration(block.slice(start));
    };

    const filterStyleRuleText = (ruleText: string): string => {
      let opening = -1;
      let quote = '';
      let escaped = false;
      let comment = false;
      let parentheses = 0;
      let brackets = 0;

      for (let i = 0; i < ruleText.length; i++) {
        const char = ruleText[i];
        if (comment) {
          if (char === '*' && ruleText[i + 1] === '/') {
            comment = false;
            i++;
          }
        } else if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (quote) {
          if (char === quote) quote = '';
        } else if (char === '/' && ruleText[i + 1] === '*') {
          comment = true;
          i++;
        } else if (char === '"' || char === "'") {
          quote = char;
        } else if (char === '(') {
          parentheses++;
        } else if (char === ')') {
          parentheses = Math.max(0, parentheses - 1);
        } else if (char === '[') {
          brackets++;
        } else if (char === ']') {
          brackets = Math.max(0, brackets - 1);
        } else if (char === '{' && parentheses === 0 && brackets === 0) {
          opening = i;
          break;
        }
      }

      if (opening < 0 || ruleText.slice(0, opening).trimStart().startsWith('@')) {
        return ruleText;
      }

      let closing = -1;
      let depth = 1;
      quote = '';
      escaped = false;
      comment = false;

      for (let i = opening + 1; i < ruleText.length; i++) {
        const char = ruleText[i];
        if (comment) {
          if (char === '*' && ruleText[i + 1] === '/') {
            comment = false;
            i++;
          }
        } else if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (quote) {
          if (char === quote) quote = '';
        } else if (char === '/' && ruleText[i + 1] === '*') {
          comment = true;
          i++;
        } else if (char === '"' || char === "'") {
          quote = char;
        } else if (char === '{') {
          depth++;
        } else if (char === '}') {
          depth--;
          if (depth === 0) {
            closing = i;
            break;
          }
        }
      }

      if (closing < 0) return ruleText;
      return ruleText.slice(0, opening + 1) +
        filterDeclarationBlock(ruleText.slice(opening + 1, closing)) +
        ruleText.slice(closing);
    };

    const filterFontShorthand = (value: string) => {
      animationFontStyle.removeProperty('font');
      animationFontStyle.setProperty('font', value);
      return animationFontStyle.getPropertyValue('font') || value;
    };

    const filterAnimationValue = (key: string, value: any) => {
      const property = key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`).toLowerCase();
      const filter = property === 'font-family'
        ? filterFontFamilies
        : property === 'font'
          ? filterFontShorthand
          : null;
      if (!filter) return value;

      if (typeof value === 'string') return filter(value);
      if (Array.isArray(value)) {
        return value.map((item) => typeof item === 'string' ? filter(item) : item);
      }
      return value;
    };

    const filterAnimationKeyframes = (keyframes: any): any => {
      if (!keyframes || typeof keyframes !== 'object') return keyframes;

      const filterFrame = (frame: any) => {
        if (!frame || typeof frame !== 'object') return frame;

        const filtered = { ...frame };
        for (const key of Object.keys(filtered)) {
          filtered[key] = filterAnimationValue(key, filtered[key]);
        }
        return filtered;
      };

      if (Array.isArray(keyframes) ||
          (typeof keyframes[Symbol.iterator] === 'function' && typeof keyframes !== 'string')) {
        return Array.from(keyframes, filterFrame);
      }

      // Property-indexed keyframes store each property's values as a sequence.
      const filtered = { ...keyframes };
      for (const key of Object.keys(filtered)) {
        filtered[key] = filterAnimationValue(key, filtered[key]);
      }
      return filtered;
    };

    const animationElementPrototype = win.Element?.prototype;
    if (animationElementPrototype && typeof animationElementPrototype.animate === 'function') {
      useProxy(animationElementPrototype, 'animate', {
        apply(target, thisArg, args) {
          args[0] = filterAnimationKeyframes(args[0]);
          return Reflect.apply(target, thisArg, args);
        }
      });
    }

    const keyframeEffectPrototype = (win as any).KeyframeEffect?.prototype;
    if (keyframeEffectPrototype) {
      useProxy(keyframeEffectPrototype, 'setKeyframes', {
        apply(target, thisArg, args) {
          args[0] = filterAnimationKeyframes(args[0]);
          return Reflect.apply(target, thisArg, args);
        }
      });
    }

    if (typeof (win as any).KeyframeEffect === 'function') {
      useProxy(win as any, 'KeyframeEffect', {
        construct(target, args, newTarget) {
          if (args.length > 1) args[1] = filterAnimationKeyframes(args[1]);
          return Reflect.construct(target, args, newTarget);
        }
      });
    }

    const styleProto = win.CSSStyleDeclaration.prototype;

    useProxy(styleProto, 'setProperty', {
      apply(target, thisArg: CSSStyleDeclaration, args: Parameters<CSSStyleDeclaration['setProperty']>) {
        const property = typeof args[0] === 'string' ? args[0].toLowerCase() : '';
        const value = args[1];

        if (property === 'font-family' && typeof value === 'string') {
          if (!filteringFontStyles.has(thisArg)) {
            rememberFontStyle(thisArg, value);
          }
          args[1] = filterFontFamilies(value);
        }

        const result = Reflect.apply(target, thisArg, args);

        if (property === 'font' && typeof thisArg.fontFamily === 'string') {
          const current = thisArg.fontFamily;
          if (current && !filteringFontStyles.has(thisArg)) {
            rememberFontStyle(thisArg, current);
          }
          const filtered = filterFontFamilies(current);
          if (filtered !== current) {
            filteringFontStyles.add(thisArg);
            try {
              thisArg.fontFamily = filtered;
            } finally {
              filteringFontStyles.delete(thisArg);
            }
          }
        }

        return result;
      }
    });

    /*
     * CSSStyleDeclaration exposes fontFamily/font as named properties in Chromium.
     * They are not ordinary own accessors, so useSetterProxy() cannot hook them.
     * Wrap the style getter and proxy the returned declaration instead.
     */
    const styleCache = new WeakMap<CSSStyleDeclaration, CSSStyleDeclaration>();
    const styleTargets = new WeakMap<object, CSSStyleDeclaration>();

    // CSS rule style getters may already return a wrapped declaration in Chromium.
    // Always normalize nested proxies to the original CSSStyleDeclaration so cache
    // entries, tracked styles and WeakMap keys use one stable object identity.
    const unwrapStyle = (style: CSSStyleDeclaration): CSSStyleDeclaration => {
      let target = style;
      let raw: CSSStyleDeclaration | undefined;
      while ((raw = styleTargets.get(target))) {
        target = raw;
      }
      return target;
    };

    const wrapStyle = (style: CSSStyleDeclaration): CSSStyleDeclaration => {
      const targetStyle = unwrapStyle(style);
      const cached = styleCache.get(targetStyle);
      if (cached) return cached;

      const methods = new Map<PropertyKey, Function>();
      let proxy: CSSStyleDeclaration;

      proxy = newProxy(targetStyle, {
        get(target, property) {
          const value = Reflect.get(target, property, target);
          if (typeof value !== 'function' || property === 'constructor') {
            return value;
          }

          const cachedMethod = methods.get(property);
          if (cachedMethod) return cachedMethod;

          const method = newProxy(value, {
            apply(fn, thisArg, args) {
              const receiver =
                thisArg != null &&
                (typeof thisArg === 'object' || typeof thisArg === 'function')
                  ? styleTargets.get(thisArg) ?? thisArg
                  : thisArg;

              return Reflect.apply(fn, receiver, args);
            }
          });
          methods.set(property, method);
          return method;
        },

        set(target, property, value) {
          // Preserve quotes until filtering; native CSSOM setters may normalize them.
          if (property === 'fontFamily' && typeof value === 'string') {
            if (!filteringFontStyles.has(target)) rememberFontStyle(target, value);
            return Reflect.set(target, property, filterFontFamilies(value), target);
          }

          const result = Reflect.set(target, property, value, target);
          if (result && (property === 'font' || property === 'cssText')) {
            const current = target.fontFamily;
            if (current) {
              rememberFontStyle(target, current);
              const filtered = filterFontFamilies(current);
              if (filtered !== current) {
                filteringFontStyles.add(target);
                try {
                  target.setProperty('font-family', filtered);
                } finally {
                  filteringFontStyles.delete(target);
                }
              }
            }
          }
          return result;
        }
      });

      styleCache.set(targetStyle, proxy);
      styleTargets.set(proxy, targetStyle);
      return proxy;
    };

    const filterStyleDeclaration = (style: CSSStyleDeclaration) => {
      const target = unwrapStyle(style);
      const current = target.getPropertyValue('font-family');
      if (!current) return;

      if (!originalFontFamilies.has(target)) {
        rememberFontStyle(target, current);
      }

      const original = originalFontFamilies.get(target) ?? current;
      const filtered = filterFontFamilies(original);
      if (filtered !== current) {
        filteringFontStyles.add(target);
        try {
          target.setProperty(
            'font-family',
            filtered,
            target.getPropertyPriority('font-family')
          );
        } finally {
          filteringFontStyles.delete(target);
        }
      }
    };

    // Firefox can retain CSSStyleProperties after their CSSRule is detached.
    // Those declarations may still be readable, but writes can throw NS_ERROR_NOT_AVAILABLE.
    const isStyleDeclarationAttached = (style: CSSStyleDeclaration): boolean => {
      try {
        let rule = style.parentRule;
        if (!rule) return true;

        while (rule.parentRule) {
          const parent = rule.parentRule as CSSGroupingRule;
          if (!Array.from(parent.cssRules).includes(rule)) return false;
          rule = parent;
        }

        const sheet = rule.parentStyleSheet;
        return !!sheet && Array.from(sheet.cssRules).includes(rule);
      } catch {
        return false;
      }
    };

    // A page may declare a font-family before its @font-face rule is available.
    // Re-evaluate prior declarations when a URL-backed web font is discovered.
    const refreshTrackedFontStyles = () => {
      if (refreshingFontStyles) return;
      refreshingFontStyles = true;
      try {
        for (const style of Array.from(trackedFontStyles)) {
          if (!isStyleDeclarationAttached(style)) {
            trackedFontStyles.delete(style);
            originalFontFamilies.delete(style);
            continue;
          }

          try {
            filterStyleDeclaration(style);
          } catch (error) {
            if (isStyleDeclarationAttached(style)) throw error;
            trackedFontStyles.delete(style);
            originalFontFamilies.delete(style);
          }
        }
      } finally {
        refreshingFontStyles = false;
      }
    };

    const wrapStyleDescriptor = (proto: object) => {
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'style');
      if (!descriptor?.get || !descriptor.configurable) return;

      const wrappedDescriptor: PropertyDescriptor = {
        ...descriptor,
        get: newProxy(descriptor.get, {
          apply(target, thisArg, args) {
            const style = Reflect.apply(target, thisArg, args) as CSSStyleDeclaration;
            return style ? wrapStyle(style) : style;
          }
        }),
      };

      // Keep the native setter, but filter immediately after replacing the declaration.
      if (descriptor.set) {
        wrappedDescriptor.set = newProxy(descriptor.set, {
          apply(target, thisArg, args) {
            const result = Reflect.apply(target, thisArg, args);
            const style = Reflect.apply(descriptor.get!, thisArg, []) as CSSStyleDeclaration;
            if (style) {
              const current = style.getPropertyValue('font-family');
              if (current) rememberFontStyle(style, current);
              filterStyleDeclaration(wrapStyle(style));
            }
            return result;
          }
        });
      }

      Object.defineProperty(proto, 'style', wrappedDescriptor);
    };

    const stylePrototypes = [
      win.HTMLElement?.prototype,
      win.SVGElement?.prototype,
      (win as any).MathMLElement?.prototype,
    ].filter((proto): proto is object => !!proto);

    for (const proto of stylePrototypes) {
      wrapStyleDescriptor(proto);
    }

    /*
     * CSS rule declarations use their own style getters. Do not wrap
     * CSSFontFaceRule: its font-family names a web-font face, not a
     * requested system font.
     */
    const ruleStylePrototypes = [
      (win as any).CSSStyleRule?.prototype,
      (win as any).CSSKeyframeRule?.prototype,
      (win as any).CSSPageRule?.prototype,
      (win as any).CSSMarginRule?.prototype,
    ].filter((proto): proto is object => !!proto);

    for (const proto of ruleStylePrototypes) {
      wrapStyleDescriptor(proto);
    }

    function filterStyleElement(element: HTMLStyleElement): void {
      try {
        const sheet = element.sheet;
        if (sheet) filterStyleSheet(sheet);
      } catch { }
    }

    const findStyleElement = (node: Node | null): HTMLStyleElement | null => {
      let current = node;
      while (current) {
        if (
          current.nodeType === 1 &&
          (current as Element).localName === 'style'
        ) {
          return current as HTMLStyleElement;
        }
        current = current.parentNode;
      }
      return null;
    };

    const filterStyleOwner = (node: Node | null) => {
      const owner = findStyleElement(node);
      if (owner) filterStyleElement(owner);
    };

    let scanShadowRoots: ((node: Node) => void) | undefined;

    const filterInlineStyleTree = (node: Node | null) => {
      if (!node || typeof node !== 'object') return;

      if (node.nodeType === 1) {
        const element = node as Element;
        if (element.hasAttribute('style')) filterElementStyle(element, true);
        if (element.localName === 'template') {
          filterInlineStyleTree((element as HTMLTemplateElement).content);
        }
      }

      const root = node as ParentNode;
      if (typeof root.querySelectorAll !== 'function') return;

      for (const element of Array.from(root.querySelectorAll('[style]'))) {
        filterElementStyle(element, true);
      }
      for (const template of Array.from(root.querySelectorAll('template'))) {
        filterInlineStyleTree((template as HTMLTemplateElement).content);
      }
    };

    const filterSvgFontFamily = (element: Element, preserveOriginal = false) => {
      if (element.namespaceURI !== svgNamespace) return;
      if (!element.hasAttribute('font-family')) {
        originalSvgFontFamilies.delete(element);
        forgetTrackedElement(element, trackedSvgFontElements, trackedSvgFontElementRefs);
        return;
      }

      rememberTrackedElement(element, trackedSvgFontElements, trackedSvgFontElementRefs);
      const current = element.getAttribute('font-family') ?? '';
      if (!preserveOriginal || !originalSvgFontFamilies.has(element)) {
        originalSvgFontFamilies.set(element, current);
      }

      const original = originalSvgFontFamilies.get(element) ?? current;
      const filtered = filterFontFamilies(original);
      if (filtered === current) return;

      filteringSvgFontAttributes.add(element);
      try {
        element.setAttribute('font-family', filtered);
      } finally {
        filteringSvgFontAttributes.delete(element);
      }
    };

    const filterSvgFontFamilyTree = (node: Node | null) => {
      if (!node || typeof node !== 'object') return;

      if (node.nodeType === 1) {
        const element = node as Element;
        filterSvgFontFamily(element, true);
        if (element.localName === 'template') {
          filterSvgFontFamilyTree((element as HTMLTemplateElement).content);
        }
      }

      const root = node as ParentNode;
      if (typeof root.querySelectorAll !== 'function') return;

      for (const element of Array.from(root.querySelectorAll('[font-family]'))) {
        filterSvgFontFamily(element, true);
      }
      for (const template of Array.from(root.querySelectorAll('template'))) {
        filterSvgFontFamilyTree((template as HTMLTemplateElement).content);
      }
    };

    const refreshTrackedSvgFontFamilies = () => {
      for (const reference of Array.from(trackedSvgFontElements)) {
        const element = reference.deref();
        if (!element || !element.isConnected) {
          trackedSvgFontElements.delete(reference);
          if (element) trackedSvgFontElementRefs.delete(element);
          continue;
        }
        filterSvgFontFamily(element, true);
      }
    };

    const filterHtmlFontFace = (element: Element, preserveOriginal = false) => {
      if (element.namespaceURI !== htmlNamespace || element.localName !== 'font') return;
      if (!element.hasAttribute('face')) {
        originalHtmlFontFaces.delete(element);
        forgetTrackedElement(element, trackedHtmlFontElements, trackedHtmlFontElementRefs);
        return;
      }

      rememberTrackedElement(element, trackedHtmlFontElements, trackedHtmlFontElementRefs);
      const current = element.getAttribute('face') ?? '';
      if (!preserveOriginal || !originalHtmlFontFaces.has(element)) {
        originalHtmlFontFaces.set(element, current);
      }

      const original = originalHtmlFontFaces.get(element) ?? current;
      const filtered = filterFontFamilies(original);
      if (filtered === current) return;

      filteringHtmlFontAttributes.add(element);
      try {
        element.setAttribute('face', filtered);
      } finally {
        filteringHtmlFontAttributes.delete(element);
      }
    };

    const filterHtmlFontFaceTree = (node: Node | null) => {
      if (!node || typeof node !== 'object') return;

      if (node.nodeType === 1) {
        filterHtmlFontFace(node as Element, true);
        if ((node as Element).localName === 'template') {
          filterHtmlFontFaceTree((node as HTMLTemplateElement).content);
        }
      }

      const root = node as ParentNode;
      if (typeof root.querySelectorAll !== 'function') return;

      for (const element of Array.from(root.querySelectorAll('font[face]'))) {
        filterHtmlFontFace(element, true);
      }
      for (const template of Array.from(root.querySelectorAll('template'))) {
        filterHtmlFontFaceTree((template as HTMLTemplateElement).content);
      }
    };

    const refreshTrackedHtmlFontFaces = () => {
      for (const reference of Array.from(trackedHtmlFontElements)) {
        const element = reference.deref();
        if (!element || !element.isConnected) {
          trackedHtmlFontElements.delete(reference);
          if (element) trackedHtmlFontElementRefs.delete(element);
          continue;
        }
        filterHtmlFontFace(element, true);
      }
    };

    const filterStyleTree = (node: Node | null) => {
      if (!node) return;
      filterInlineStyleTree(node);
      filterSvgFontFamilyTree(node);
      filterHtmlFontFaceTree(node);

      if (node.nodeType === 1) {
        const element = node as Element;
        if (element.localName === 'style') {
          filterStyleElement(element as HTMLStyleElement);
        }
        for (const style of Array.from(element.querySelectorAll('style'))) {
          filterStyleElement(style as HTMLStyleElement);
        }
      } else if (node.nodeType === 9 || node.nodeType === 11) {
        const root = node as Document | DocumentFragment;
        for (const style of Array.from(root.querySelectorAll('style'))) {
          filterStyleElement(style as HTMLStyleElement);
        }
      } else {
        filterStyleOwner(node);
      }

      // querySelectorAll() does not cross Shadow DOM boundaries.
      scanShadowRoots?.(node);
    };

    const collectStyleElements = (node: any): HTMLStyleElement[] => {
      if (!node || typeof node !== 'object') return [];

      const styles: HTMLStyleElement[] = [];
      if (node.nodeType === 1 && node.localName === 'style') {
        styles.push(node as HTMLStyleElement);
      }
      if (typeof node.querySelectorAll === 'function') {
        styles.push(...Array.from(node.querySelectorAll('style')) as HTMLStyleElement[]);
      }
      return styles;
    };

    const collectStyleLinks = (node: any): HTMLLinkElement[] => {
      if (!node || typeof node !== 'object') return [];

      const links: HTMLLinkElement[] = [];
      if (node.nodeType === 1 && node.localName === 'link') {
        links.push(node as HTMLLinkElement);
      }
      if (typeof node.querySelectorAll === 'function') {
        links.push(...Array.from(node.querySelectorAll('link')) as HTMLLinkElement[]);
      }
      return links;
    };

    const isFontFaceRule = (rule: CSSRule) => {
      const FontFaceRule = (win as any).CSSFontFaceRule;
      return !!(FontFaceRule && rule instanceof FontFaceRule) || rule.type === 5;
    };

    let replacingFontFaceRule = false;

    // CSSFontFaceRule.style is read-only in Firefox. Replace the rule through
    // its parent rule list instead of trying to mutate its descriptors.
    const replaceFontFaceRule = (
      rule: CSSRule,
      style: CSSStyleDeclaration,
      src: string
    ): CSSRule | null => {
      const parent = (rule as any).parentRule ?? (rule as any).parentStyleSheet;
      if (!parent?.cssRules || typeof parent.deleteRule !== 'function' ||
          typeof parent.insertRule !== 'function') {
        return null;
      }

      const index = Array.from(parent.cssRules as CSSRuleList).indexOf(rule);
      if (index < 0) return null;

      const declarations: string[] = [];
      let hasSrc = false;
      for (let i = 0; i < style.length; i++) {
        const name = style.item(i);
        if (!name) continue;

        const isSrc = name.toLowerCase() === 'src';
        if (isSrc) hasSrc = true;
        if (isSrc && !src) continue;

        const value = isSrc ? src : style.getPropertyValue(name);
        if (!value) continue;

        const priority = style.getPropertyPriority(name);
        declarations.push(name + ': ' + value + (priority ? ' !' + priority : '') + ';');
      }

      if (src && !hasSrc) declarations.push('src: ' + src + ';');

      const ruleText = '@font-face { ' + declarations.join(' ') + ' }';
      if (replacingFontFaceRule) return null;

      replacingFontFaceRule = true;
      try {
        parent.insertRule(ruleText, index + 1);
        try {
          parent.deleteRule(index);
        } catch {
          parent.deleteRule(index + 1);
          return null;
        }
        return parent.cssRules[index] ?? null;
      } catch {
        return null;
      } finally {
        replacingFontFaceRule = false;
      }
    };

    const filterFontFaceRule = (rule: CSSRule) => {
      if (!isFontFaceRule(rule)) return false;

      let activeRule = rule as CSSFontFaceRule;
      const style = activeRule.style;
      if (!style) return true;

      const src = style.getPropertyValue('src');
      if (src) {
        const sources = splitCssSources(src);
        const keptSources = sources.filter((source) => {
          const local = /^local\(\s*(?:(["'])(.*?)\1|([^)]*?))\s*\)$/i.exec(source);
          if (local) {
            const localFamily = normalizeFamilyName(local[2] ?? local[3] ?? '');
            return localFamily.length > 0 && allowSet.has(localFamily);
          }
          return true;
        });

        const filteredSrc = keptSources.join(', ');
        if (filteredSrc !== src) {
          try {
            if (filteredSrc) {
              style.setProperty('src', filteredSrc, style.getPropertyPriority('src'));
            } else {
              style.removeProperty('src');
            }
          } catch {
            const replacement = replaceFontFaceRule(rule, style, filteredSrc);
            if (!replacement) return true;
            activeRule = replacement as CSSFontFaceRule;
          }
        }
      }

      const activeStyle = activeRule.style;
      const hasWebSource = splitCssSources(
        activeStyle.getPropertyValue('src')
      ).some((source) => /\burl\s*\(/i.test(source));

      // Only a genuine URL-backed face is a page-provided web font. A local-only
      // alias must not become a way to bypass the system-font allowlist.
      if (hasWebSource) {
        const family = activeStyle.getPropertyValue('font-family');
        if (family) {
          const name = normalizeFamilyName(family);
          if (name) webFontFamilies.add(name);
        }
      }

      return true;
    };

    // Collect @font-face declarations before filtering ordinary rules in the
    // same stylesheet. This prevents stylesheet order from turning web fonts
    // (including ligature icon fonts) into sans-serif fallbacks.
    const collectWebFontRules = (
      rules: CSSRuleList,
      visited: WeakSet<CSSStyleSheet>
    ) => {
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        filterFontFaceRule(rule);

        const nestedRules = (rule as any).cssRules as CSSRuleList | undefined;
        if (nestedRules) {
          collectWebFontRules(nestedRules, visited);
        }

        const importedSheet = (rule as any).styleSheet as CSSStyleSheet | null;
        if (importedSheet && !visited.has(importedSheet)) {
          visited.add(importedSheet);
          try {
            collectWebFontRules(importedSheet.cssRules, visited);
          } catch {
            // Cross-origin imported stylesheets may deny CSSOM access.
          }
        }
      }
    };

    const collectWebFontFamilies = (sheet: CSSStyleSheet) => {
      const previousSize = webFontFamilies.size;
      const visited = new WeakSet<CSSStyleSheet>();
      visited.add(sheet);
      try {
        collectWebFontRules(sheet.cssRules, visited);
      } catch {
        // Cross-origin stylesheets may deny CSSOM access.
      }

      if (webFontFamilies.size !== previousSize) {
        refreshTrackedFontStyles();
        refreshTrackedSvgFontFamilies();
        refreshTrackedHtmlFontFaces();
      }
    };

    function filterRule(rule: CSSRule): void {
      // @font-face's font-family is a web-font definition, not a system-font request.
      if (filterFontFaceRule(rule)) return;

      const style = (rule as any).style as CSSStyleDeclaration | undefined;
      if (style && typeof style.getPropertyValue === 'function') {
        filterStyleDeclaration(wrapStyle(style));
      }

      const nestedRules = (rule as any).cssRules as CSSRuleList | undefined;
      if (nestedRules) {
        for (let i = 0; i < nestedRules.length; i++) {
          filterRule(nestedRules[i]);
        }
      }

      const importedSheet = (rule as any).styleSheet as CSSStyleSheet | null;
      if (importedSheet) filterStyleSheet(importedSheet);
    }

    function filterStyleSheet(sheet: CSSStyleSheet): void {
      try {
        // Discover every web-font family first, then filter usages in a second pass.
        collectWebFontFamilies(sheet);
        const rules = sheet.cssRules;
        for (let i = 0; i < rules.length; i++) {
          filterRule(rules[i]);
        }
      } catch {
        // Cross-origin stylesheets can expose a sheet but deny cssRules access.
      }
    }

    // Some linked stylesheets can become available before discovery/load callbacks
    // run. Filter again when page code obtains the stylesheet through these getters.
    const linkPrototype = (win as any).HTMLLinkElement?.prototype;
    if (linkPrototype) {
      useGetterProxy(linkPrototype, 'sheet', (_, getter) => ({
        apply(target, thisArg: HTMLLinkElement, args: any[]) {
          const sheet = getter.call(thisArg) as CSSStyleSheet | null;
          if (sheet) filterStyleSheet(sheet);
          return sheet;
        }
      }));
    }

    const documentPrototype = win.Document?.prototype;
    if (documentPrototype) {
      useGetterProxy(documentPrototype, 'styleSheets', (_, getter) => ({
        apply(target, thisArg: Document, args: any[]) {
          const sheets = getter.call(thisArg) as StyleSheetList;
          for (let i = 0; i < sheets.length; i++) {
            filterStyleSheet(sheets[i] as CSSStyleSheet);
          }
          return sheets;
        }
      }));
    }

    /*
     * Linked stylesheets are not reached through HTMLStyleElement.sheet.
     * Process them when discovered and again after their load event.
     */
    const observedLinks = new WeakSet<HTMLLinkElement>();

    const filterLinkStyleSheet = (link: HTMLLinkElement) => {
      if (!link.relList.contains('stylesheet')) return;

      try {
        const sheet = link.sheet;
        if (sheet) filterStyleSheet(sheet);
      } catch {
        // The browser may deny CSSOM access to a cross-origin stylesheet.
      }
    };

    const observeStyleLink = (link: HTMLLinkElement) => {
      if (!observedLinks.has(link)) {
        observedLinks.add(link);
        link.addEventListener('load', () => filterLinkStyleSheet(link));
      }

      // Handles already-loaded sheets and rel/href changes.
      filterLinkStyleSheet(link);
    };

    const processStyleSources = (node: Node) => {
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) {
        return;
      }

      const root = node as ParentNode;
      if (node.nodeType === 1) {
        const element = node as Element;

        if (element.localName === 'style') {
          filterStyleElement(element as HTMLStyleElement);
        } else if (element.localName === 'link') {
          observeStyleLink(element as HTMLLinkElement);
        }
      }

      for (const element of Array.from(
        root.querySelectorAll('style, link[rel~="stylesheet"]')
      )) {
        if (element.localName === 'style') {
          filterStyleElement(element as HTMLStyleElement);
        } else if (element.localName === 'link') {
          observeStyleLink(element as HTMLLinkElement);
        }
      }
    };

    const styleMutationObserverOptions: MutationObserverInit = {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['href', 'rel', 'style', 'font-family', 'face'],
    };

    const handleStyleMutations = (mutations: MutationRecord[]) => {
      let stylesRemoved = false;

      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          for (const node of Array.from(mutation.addedNodes)) {
            filterInlineStyleTree(node);
            filterSvgFontFamilyTree(node);
            filterHtmlFontFaceTree(node);
            processStyleSources(node);
            scanShadowRoots?.(node);
          }
          for (const node of Array.from(mutation.removedNodes)) {
            if (
              collectStyleElements(node).length ||
              collectStyleLinks(node).length ||
              Array.from(observedShadowRoots).some(root =>
                node === root.host || (node.nodeType === 1 && (node as Element).contains(root.host))
              )
            ) {
              stylesRemoved = true;
            }
          }
        } else if (
          mutation.type === 'attributes' &&
          mutation.target.nodeType === 1
        ) {
          const element = mutation.target as Element;
          if (mutation.attributeName === 'style') {
            filterElementStyle(element, true);
          } else if (mutation.attributeName === 'font-family') {
            filterSvgFontFamily(element, true);
          } else if (mutation.attributeName === 'face') {
            filterHtmlFontFace(element, true);
          }

          if (
            element.localName === 'link' &&
            (mutation.attributeName === 'href' || mutation.attributeName === 'rel')
          ) {
            observeStyleLink(element as HTMLLinkElement);
            stylesRemoved = true;
          }
        }
      }

      if (stylesRemoved) rebuildWebFontRegistry();
    };

    const observedShadowRoots = new Set<ShadowRoot>();
    const shadowRootObservers = new WeakMap<ShadowRoot, MutationObserver>();

    const observeShadowRoot = (root: ShadowRoot) => {
      if (observedShadowRoots.has(root)) return;
      observedShadowRoots.add(root);

      processStyleSources(root);
      filterInlineStyleTree(root);
      filterSvgFontFamilyTree(root);
      filterHtmlFontFaceTree(root);

      const observer = new win.MutationObserver(handleStyleMutations);
      observer.observe(root, styleMutationObserverOptions);
      shadowRootObservers.set(root, observer);

      scanShadowRoots?.(root);
    };

    scanShadowRoots = (node: Node) => {
      const elements: Element[] = [];

      if (node.nodeType === 1) {
        elements.push(node as Element);
      }

      if ('querySelectorAll' in node && typeof (node as ParentNode).querySelectorAll === 'function') {
        elements.push(...Array.from((node as ParentNode).querySelectorAll('*')));
      }

      for (const element of elements) {
        const root = element.shadowRoot;
        if (root) observeShadowRoot(root);
      }
    };

    // Rebuild from active document and ShadowRoot stylesheets so removed
    // @font-face rules no longer keep their Web Font exemption.
    rebuildWebFontRegistry = () => {
      const sheets = new Set<CSSStyleSheet>();
      const visitedRoots = new WeakSet<ShadowRoot>();

      const collectSheets = (root: Document | ShadowRoot) => {
        const styleSheets = (root as any).styleSheets as StyleSheetList | undefined;
        if (styleSheets) {
          for (let i = 0; i < styleSheets.length; i++) {
            sheets.add(styleSheets[i] as CSSStyleSheet);
          }
        }

        const adopted = (root as any).adoptedStyleSheets as CSSStyleSheet[] | undefined;
        if (adopted) {
          for (const sheet of adopted) sheets.add(sheet);
        }

        for (const element of Array.from(root.querySelectorAll('*'))) {
          const shadowRoot = element.shadowRoot;
          if (shadowRoot && !visitedRoots.has(shadowRoot)) {
            visitedRoots.add(shadowRoot);
            collectSheets(shadowRoot);
          }
        }
      };

      collectSheets(win.document);
      for (const root of Array.from(observedShadowRoots)) {
        if (!root.host.isConnected) {
          observedShadowRoots.delete(root);
          shadowRootObservers.get(root)?.disconnect();
          shadowRootObservers.delete(root);
          continue;
        }
        collectSheets(root);
      }

      const previous = new Set(webFontFamilies);
      webFontFamilies.clear();

      const visitedSheets = new WeakSet<CSSStyleSheet>();
      for (const sheet of sheets) {
        if (visitedSheets.has(sheet)) continue;
        visitedSheets.add(sheet);
        try {
          collectWebFontRules(sheet.cssRules, visitedSheets);
        } catch {
          // Cross-origin stylesheets may deny CSSOM access.
        }
      }

      if (
        previous.size !== webFontFamilies.size ||
        Array.from(previous).some((family) => !webFontFamilies.has(family))
      ) {
        refreshTrackedFontStyles();
        refreshTrackedSvgFontFamilies();
        refreshTrackedHtmlFontFaces();
      }
    };

    // Constructed stylesheets can be adopted after their rules were created.
    const adoptedSheetProxies = new WeakMap<CSSStyleSheet[], CSSStyleSheet[]>();
    const wrapAdoptedSheets = (sheets: CSSStyleSheet[]) => {
      const existing = adoptedSheetProxies.get(sheets);
      if (existing) return existing;

      const proxy = newProxy(sheets, {
        get(target, property, receiver) {
          if (typeof property === 'string' && [
            'copyWithin', 'fill', 'pop', 'push', 'reverse',
            'shift', 'sort', 'splice', 'unshift',
          ].includes(property)) {
            return (...args: any[]) => {
              const result = Reflect.apply((Array.prototype as any)[property], target, args);
              for (const sheet of target) filterStyleSheet(sheet);
              rebuildWebFontRegistry();
              return result;
            };
          }
          return Reflect.get(target, property, receiver);
        }
      });

      adoptedSheetProxies.set(sheets, proxy);
      return proxy;
    };
    const adoptedStyleSheetsHandler = {
      apply(target: Function, thisArg: Document | ShadowRoot, args: any[]) {
        const result = Reflect.apply(target, thisArg, args);
        for (const sheet of args[0] ?? []) filterStyleSheet(sheet);
        rebuildWebFontRegistry();
        return result;
      }
    };
    for (const proto of [win.Document?.prototype, (win as any).ShadowRoot?.prototype]) {
      if (!proto) continue;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'adoptedStyleSheets');
      if (descriptor?.get) {
        useGetterProxy(proto, 'adoptedStyleSheets', (_, getter) => ({
          apply(_target, thisArg, args) {
            return wrapAdoptedSheets(getter.call(thisArg) as CSSStyleSheet[]);
          }
        }));
      }
      if (descriptor?.set) {
        useSetterProxy(proto, 'adoptedStyleSheets', adoptedStyleSheetsHandler);
      }
    }

    // Discover URL-backed @font-face declarations across all readable document
    // stylesheets before filtering any family references. This avoids sheet-order
    // dependent false positives when a font face is declared in another sheet.
    const initialStyleSheets = Array.from(win.document.styleSheets) as CSSStyleSheet[];
    for (const sheet of initialStyleSheets) {
      collectWebFontFamilies(sheet);
    }

    // Scan existing document stylesheets and any open ShadowRoots already present.
    processStyleSources(win.document);
    filterSvgFontFamilyTree(win.document);
    filterHtmlFontFaceTree(win.document);
    for (const sheet of initialStyleSheets) {
      filterStyleSheet(sheet);
    }
    scanShadowRoots(win.document);
    rebuildWebFontRegistry();

    // Observe dynamically inserted document styles and links.
    const styleSourceObserver = new win.MutationObserver(handleStyleMutations);
    styleSourceObserver.observe(win.document, styleMutationObserverOptions);

    // A MutationObserver runs asynchronously and can discover a link only after
    // insertion. Capture resource load events as a fallback for links whose load
    // completes before the observer has attached a per-link listener.
    win.document.addEventListener('load', (event: Event) => {
      const target = event.target;
      if (target && (target as Element).localName === 'link') {
        filterLinkStyleSheet(target as HTMLLinkElement);
      }
    }, true);

    function filterElementStyle(element: Element, preserveOriginal = false): void {
      const style = (element as any).style as CSSStyleDeclaration | undefined;
      if (style) {
        const target = unwrapStyle(style);
        const current = target.getPropertyValue('font-family');
        if (current && (!preserveOriginal || !originalFontFamilies.has(target))) {
          rememberFontStyle(target, current);
        }
        filterStyleDeclaration(target);
      }
    }

    // CSSStyleSheet and CSSGroupingRule parse declarations without calling setProperty().
    const insertRuleHandler = {
      apply(target: Function, thisArg: any, args: any[]) {
        if (typeof args[0] === 'string') {
          args[0] = filterStyleRuleText(args[0]);
        }
        const index = Reflect.apply(target, thisArg, args) as number;
        if (replacingFontFaceRule) return index;

        try {
          const rule = thisArg.cssRules?.[index] as CSSRule | undefined;
          if (rule) {
            filterRule(rule);
            rebuildWebFontRegistry();
          }
        } catch { }
        return index;
      }
    };

    const styleSheetPrototype = (win as any).CSSStyleSheet?.prototype;
    if (styleSheetPrototype) {
      useProxy(styleSheetPrototype, 'insertRule', insertRuleHandler);
      useProxy(styleSheetPrototype, 'replaceSync', {
        apply(target: Function, thisArg: CSSStyleSheet, args: any[]) {
          const result = Reflect.apply(target, thisArg, args);
          filterStyleSheet(thisArg);
          rebuildWebFontRegistry();
          return result;
        }
      });
      useProxy(styleSheetPrototype, 'replace', {
        apply(target: Function, thisArg: CSSStyleSheet, args: any[]) {
          const promise = Reflect.apply(target, thisArg, args) as Promise<CSSStyleSheet>;
          return promise.then((sheet) => {
            filterStyleSheet(sheet);
            rebuildWebFontRegistry();
            return sheet;
          });
        }
      });
    }

    const groupingRulePrototype = (win as any).CSSGroupingRule?.prototype;
    if (groupingRulePrototype) {
      useProxy(groupingRulePrototype, 'insertRule', insertRuleHandler);
      useProxy(groupingRulePrototype, 'deleteRule', {
        apply(target: Function, thisArg: CSSGroupingRule, args: any[]) {
          const result = Reflect.apply(target, thisArg, args);
          if (!replacingFontFaceRule) rebuildWebFontRegistry();
          return result;
        }
      });
    }
    if (styleSheetPrototype) {
      useProxy(styleSheetPrototype, 'deleteRule', {
        apply(target: Function, thisArg: CSSStyleSheet, args: any[]) {
          const result = Reflect.apply(target, thisArg, args);
          if (!replacingFontFaceRule) rebuildWebFontRegistry();
          return result;
        }
      });
    }

    // CSS text in a connected <style> element is parsed into a stylesheet immediately.
    useSetterProxy(win.Node.prototype, ['textContent', 'nodeValue'], {
      apply(target, thisArg, args) {
        const result = Reflect.apply(target, thisArg, args);
        filterStyleOwner(thisArg as Node);
        return result;
      }
    });

    useSetterProxy(win.Element.prototype, 'innerHTML', {
      apply(target, thisArg, args) {
        const result = Reflect.apply(target, thisArg, args);
        filterStyleTree(thisArg as Node);
        return result;
      }
    });

    // ShadowRoot has its own innerHTML setter; Element.prototype does not cover it.
    // Closed roots are not discoverable through element.shadowRoot.
    useProxy(win.Element.prototype, 'attachShadow', {
      apply(target, thisArg: Element, args: [ShadowRootInit]) {
        const root = Reflect.apply(target, thisArg, args) as ShadowRoot;
        observeShadowRoot(root);
        return root;
      }
    });

    const shadowRootPrototype = (win as any).ShadowRoot?.prototype;
    if (shadowRootPrototype) {
      useSetterProxy(shadowRootPrototype, 'innerHTML', {
        apply(target, thisArg: ShadowRoot, args) {
          const result = Reflect.apply(target, thisArg, args);
          filterStyleTree(thisArg);
          return result;
        }
      });
    }

    // setHTMLUnsafe() can create Declarative Shadow Roots while parsing a fragment.
    // Scan the host subtree afterwards and install observers on each discovered open root.
    const setHTMLUnsafeHandler = {
      apply(target: Function, thisArg: Element | ShadowRoot, args: any[]) {
        const result = Reflect.apply(target, thisArg, args);
        filterStyleTree(thisArg as Node);
        processStyleSources(thisArg as Node);
        scanShadowRoots?.(thisArg as Node);
        return result;
      }
    };

    useProxy(win.Element.prototype as any, 'setHTMLUnsafe' as any, setHTMLUnsafeHandler);
    if (shadowRootPrototype) {
      useProxy(shadowRootPrototype, 'setHTMLUnsafe' as any, setHTMLUnsafeHandler);
    }

    const characterDataPrototype = (win as any).CharacterData?.prototype;
    if (characterDataPrototype) {
      useSetterProxy(characterDataPrototype, 'data', {
        apply(target, thisArg, args) {
          const result = Reflect.apply(target, thisArg, args);
          filterStyleOwner(thisArg as Node);
          return result;
        }
      });
      useProxy(characterDataPrototype, [
        'appendData', 'deleteData', 'insertData', 'replaceData',
      ], {
        apply(target, thisArg, args) {
          const result = Reflect.apply(target, thisArg, args);
          filterStyleOwner(thisArg as Node);
          return result;
        }
      });
    }

    // Capture style elements before insertion because DocumentFragments are emptied by insertion.
    const nodeInsertionHandler = {
      apply(target: Function, thisArg: Node, args: any[]) {
        const styles = collectStyleElements(args[0]);
        const links = collectStyleLinks(args[0]);
        filterInlineStyleTree(args[0] as Node);
        filterSvgFontFamilyTree(args[0] as Node);
        // Attach before native insertion starts the stylesheet fetch.
        for (const link of links) observeStyleLink(link);
        const result = Reflect.apply(target, thisArg, args);
        filterStyleOwner(thisArg);
        for (const style of styles) filterStyleElement(style);
        for (const link of links) filterLinkStyleSheet(link);
        return result;
      }
    };

    useProxy(win.Node.prototype, [
      'appendChild', 'insertBefore', 'replaceChild',
    ], nodeInsertionHandler);

    const parentNodeHandler = {
      apply(target: Function, thisArg: Node, args: any[]) {
        const styles = args.flatMap((value) => collectStyleElements(value));
        const links = args.flatMap((value) => collectStyleLinks(value));
        for (const value of args) {
          filterInlineStyleTree(value as Node);
          filterSvgFontFamilyTree(value as Node);
        }
        // Register link listeners before append()/prepend()/replaceChildren() starts fetching.
        for (const link of links) observeStyleLink(link);
        const result = Reflect.apply(target, thisArg, args);
        filterStyleOwner(thisArg);
        for (const style of styles) filterStyleElement(style);
        for (const link of links) filterLinkStyleSheet(link);
        return result;
      }
    };

    const parentNodePrototypes = [
      win.Element?.prototype,
      win.Document?.prototype,
      win.DocumentFragment?.prototype,
    ].filter((proto) => proto != null);

    for (const proto of parentNodePrototypes) {
      useProxy(proto, ['append', 'prepend', 'replaceChildren'], parentNodeHandler);
    }

    // ShadowRoot exposes ParentNode methods on its own prototype in Chromium.
    // Hook it explicitly rather than relying on DocumentFragment inheritance.
    const shadowRootParentPrototype = (win as any).ShadowRoot?.prototype;
    if (shadowRootParentPrototype) {
      useProxy(shadowRootParentPrototype, [
        'append', 'prepend', 'replaceChildren',
      ], parentNodeHandler);
    }

    const adjacentContentHandler = {
      apply(target: Function, thisArg: Element, args: any[]) {
        const result = Reflect.apply(target, thisArg, args);
        filterStyleOwner(thisArg);

        if (typeof args[0] === 'string') {
          const position = args[0].toLowerCase();
          const root = position === 'beforebegin' || position === 'afterend'
            ? thisArg.parentNode
            : thisArg;
          filterStyleTree(root);
        }

        return result;
      }
    };

    useProxy(win.Element.prototype, [
      'insertAdjacentHTML', 'insertAdjacentText',
    ], adjacentContentHandler);

    if (typeof (win.Range.prototype as any).createContextualFragment === 'function') {
      useProxy(win.Range.prototype, 'createContextualFragment', {
        apply(target, thisArg: Range, args) {
          const fragment = Reflect.apply(target, thisArg, args) as DocumentFragment;
          filterStyleTree(fragment);
          return fragment;
        }
      });
    }

    if (typeof (win.Range.prototype as any).insertNode === 'function') {
      useProxy(win.Range.prototype, 'insertNode', {
        apply(target: Function, thisArg: Range, args: any[]) {
          const styles = collectStyleElements(args[0]);
          filterInlineStyleTree(args[0] as Node);
          filterSvgFontFamilyTree(args[0] as Node);
          const result = Reflect.apply(target, thisArg, args);
          filterStyleOwner(thisArg.commonAncestorContainer);
          for (const style of styles) filterStyleElement(style);
          return result;
        }
      });
    }

    const domParserPrototype = (win as any).DOMParser?.prototype;
    if (domParserPrototype) {
      useProxy(domParserPrototype, 'parseFromString', {
        apply(target, thisArg, args) {
          const parsed = Reflect.apply(target, thisArg, args) as Document;
          filterStyleTree(parsed);
          return parsed;
        }
      });
    }

    const elementPrototype = win.Element.prototype;
    if (Object.getOwnPropertyDescriptor(elementPrototype, 'outerHTML')?.set) {
      useSetterProxy(elementPrototype, 'outerHTML', {
        apply(target, thisArg: Element, args) {
          const parent = thisArg.parentNode;
          const result = Reflect.apply(target, thisArg, args);
          filterStyleTree(parent);
          return result;
        }
      });
    }

    // setAttribute() writes the style attribute directly, bypassing style setters.
    useProxy(win.Element.prototype, 'setAttribute', {
      apply(target, thisArg: Element, args) {
        const result = Reflect.apply(target, thisArg, args);
        if (typeof args[0] === 'string' && args[0].toLowerCase() === 'style') {
          filterElementStyle(thisArg);
        } else if (
          !filteringSvgFontAttributes.has(thisArg) &&
          thisArg.namespaceURI === svgNamespace &&
          args[0] === 'font-family'
        ) {
          filterSvgFontFamily(thisArg);
        } else if (
          !filteringHtmlFontAttributes.has(thisArg) &&
          thisArg.namespaceURI === htmlNamespace &&
          thisArg.localName === 'font' &&
          typeof args[0] === 'string' &&
          args[0].toLowerCase() === 'face'
        ) {
          filterHtmlFontFace(thisArg);
        }
        return result;
      }
    });

    useProxy(win.Element.prototype, 'setAttributeNS', {
      apply(target, thisArg: Element, args) {
        const result = Reflect.apply(target, thisArg, args);
        if (
          args[0] == null &&
          typeof args[1] === 'string' &&
          args[1].toLowerCase() === 'style'
        ) {
          filterElementStyle(thisArg);
        } else if (
          args[0] == null &&
          args[1] === 'font-family' &&
          !filteringSvgFontAttributes.has(thisArg)
        ) {
          filterSvgFontFamily(thisArg);
        } else if (
          args[0] == null &&
          typeof args[1] === 'string' &&
          args[1].toLowerCase() === 'face' &&
          !filteringHtmlFontAttributes.has(thisArg)
        ) {
          filterHtmlFontFace(thisArg);
        }
        return result;
      }
    });

    const attrPrototype = win.Attr?.prototype;
    if (attrPrototype) {
      useSetterProxy(attrPrototype, 'value', {
        apply(target, thisArg: Attr, args) {
          const result = Reflect.apply(target, thisArg, args);
          const owner = thisArg.ownerElement;
          if (owner && thisArg.namespaceURI == null) {
            if (thisArg.name.toLowerCase() === 'style') filterElementStyle(owner);
            else if (thisArg.name === 'font-family') filterSvgFontFamily(owner);
            else if (thisArg.name.toLowerCase() === 'face') filterHtmlFontFace(owner);
          }
          return result;
        }
      });
    }

    const attributeNodeHandler = {
      apply(target: Function, thisArg: Element, args: [Attr]) {
        const result = Reflect.apply(target, thisArg, args);
        const attribute = args[0];
        if (attribute?.namespaceURI == null) {
          if (attribute.name.toLowerCase() === 'style') filterElementStyle(thisArg);
          else if (attribute.name === 'font-family') filterSvgFontFamily(thisArg);
          else if (attribute.name.toLowerCase() === 'face') filterHtmlFontFace(thisArg);
        }
        return result;
      }
    };
    useProxy(elementPrototype, ['setAttributeNode', 'setAttributeNodeNS'], attributeNodeHandler);

    const fontElementPrototype = (win as any).HTMLFontElement?.prototype;
    if (fontElementPrototype) {
      useSetterProxy(fontElementPrototype, 'face', (key, setter) => ({
        apply(target, thisArg: Element, args) {
          const result = setter.call(thisArg, args[0]);
          if (!filteringHtmlFontAttributes.has(thisArg)) {
            filterHtmlFontFace(thisArg);
          }
          return result;
        }
      }));
    }
  }
  return webFontFamilies;
}
