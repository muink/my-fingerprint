/*
 * my-fingerprint: css.ts regression checks
 * Run this whole file in the DevTools console of a page where my-fingerprint is enabled.
 * The probe family must NOT be in the configured font allowlist.
 * This script creates a temporary off-screen test root and removes it after the run.
 */
(async () => {
  'use strict';

  const PROBE = '__myfp_probe_not_allowed__';
  const PROBE_LIST = `"${PROBE}", monospace`;
  const CSS_RULE = `.myfp-probe { font-family: ${PROBE_LIST}; }`;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const results = [];
  const objectUrls = [];
  const root = document.createElement('div');
  root.id = `myfp-css-regression-${Date.now()}`;
  root.style.cssText = 'position:fixed;left:-10000px;top:0;width:500px;height:500px;overflow:hidden;';
  document.documentElement.appendChild(root);

  const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  function checkFontValue(style, element) {
    const declaration = style?.getPropertyValue('font-family') ?? '';
    const computed = element ? getComputedStyle(element).fontFamily : '';
    const joined = `${declaration} ${computed}`.toLowerCase();
    return {
      pass: !!declaration && !joined.includes(PROBE.toLowerCase()) && joined.includes('monospace'),
      declaration,
      computed: computed || undefined,
    };
  }

  function readRule(rule) {
    return checkFontValue(rule?.style, null);
  }

  function makeSvgText() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    const text = document.createElementNS(SVG_NS, 'text');
    svg.appendChild(text);
    return { svg, text };
  }

  function checkSvgFontFamily(element, checkComputed = true) {
    const declaration = element?.getAttribute('font-family') ?? '';
    const computed = element && checkComputed ? getComputedStyle(element).fontFamily : '';
    const joined = `${declaration} ${computed}`.toLowerCase();
    return {
      pass: !!declaration &&
        !joined.includes(PROBE.toLowerCase()) &&
        declaration.toLowerCase().includes('monospace') &&
        (!checkComputed || computed.toLowerCase().includes('monospace')),
      declaration,
      computed: computed || undefined,
    };
  }

  async function test(name, callback) {
    try {
      const detail = await callback();
      const normalized = typeof detail === 'boolean' ? { pass: detail } : (detail ?? {});
      results.push({ name, status: normalized.pass === true ? 'PASS' : normalized.pass === false ? 'FAIL' : 'INFO', ...normalized });
    } catch (error) {
      results.push({ name, status: 'ERROR', error: String(error?.stack || error) });
    }
  }

  function makeElement(tag = 'div') {
    const element = document.createElement(tag);
    root.appendChild(element);
    return element;
  }

  function makeStyle(css = CSS_RULE, parent = root) {
    const style = document.createElement('style');
    parent.appendChild(style);
    style.textContent = css;
    return style;
  }

  function waitForLink(link, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('stylesheet load timeout')), timeoutMs);
      link.addEventListener('load', () => { clearTimeout(timer); resolve(); }, { once: true });
      link.addEventListener('error', () => { clearTimeout(timer); reject(new Error('stylesheet load error (possibly blocked by page CSP)')); }, { once: true });
    });
  }

  function makeBlobUrl(text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/css' }));
    objectUrls.push(url);
    return url;
  }

  // A. CSSStyleDeclaration: direct style writes and inline attributes.
  await test('A1 style.fontFamily', () => {
    const el = makeElement();
    el.style.fontFamily = PROBE_LIST;
    return checkFontValue(el.style, el);
  });

  await test('A2 style.font shorthand', () => {
    const el = makeElement();
    el.style.font = `16px ${PROBE_LIST}`;
    return checkFontValue(el.style, el);
  });

  await test('A3 style.setProperty(font shorthand)', () => {
    const el = makeElement();
    el.style.setProperty('font', `16px ${PROBE_LIST}`);
    return checkFontValue(el.style, el);
  });

  await test('A4 style.setProperty(font-family)', () => {
    const el = makeElement();
    el.style.setProperty('font-family', PROBE_LIST);
    return checkFontValue(el.style, el);
  });

  await test('A5 style.cssText', () => {
    const el = makeElement();
    el.style.cssText = `font-family: ${PROBE_LIST};`;
    return checkFontValue(el.style, el);
  });

  await test('A6 setAttribute(style)', () => {
    const el = makeElement();
    el.setAttribute('style', `font-family: ${PROBE_LIST};`);
    return checkFontValue(el.style, el);
  });

  await test('A7 setAttributeNS(null, style)', () => {
    const el = makeElement();
    el.setAttributeNS(null, 'style', `font-family: ${PROBE_LIST};`);
    return checkFontValue(el.style, el);
  });

  await test('A8 SVGElement.style.fontFamily', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    svg.appendChild(text);
    root.appendChild(svg);
    text.style.fontFamily = PROBE_LIST;
    return checkFontValue(text.style, text);
  });

  await test('A9 quoted generic family is treated as a named font', () => {
    const el = makeElement();
    el.style.fontFamily = '"ui-monospace", monospace';
    const declaration = el.style.getPropertyValue('font-family');
    return {
      pass: declaration.toLowerCase() === 'monospace',
      declaration,
    };
  });

  // B. CSSOM: CSSStyleRule, CSSGroupingRule and CSSStyleSheet mutation methods.
  await test('B1 CSSStyleSheet.insertRule', () => {
    const sheet = new CSSStyleSheet();
    sheet.insertRule(CSS_RULE, 0);
    return readRule(sheet.cssRules[0]);
  });

  await test('B2 CSSGroupingRule.insertRule (@media)', () => {
    const sheet = new CSSStyleSheet();
    sheet.insertRule('@media all {}', 0);
    const group = sheet.cssRules[0];
    group.insertRule(CSS_RULE, 0);
    return readRule(group.cssRules[0]);
  });

  await test('B3 nested @keyframes rule', () => {
    const sheet = new CSSStyleSheet();
    sheet.insertRule(`@keyframes myfpProbe { from { font-family: ${PROBE_LIST}; } }`, 0);
    return readRule(sheet.cssRules[0]?.cssRules?.[0]);
  });

  await test('B4 CSSStyleRule.style.fontFamily setter', () => {
    const sheet = new CSSStyleSheet();
    sheet.insertRule('.myfp-rule { font-family: monospace; }', 0);
    const style = sheet.cssRules[0].style;
    style.fontFamily = PROBE_LIST;
    return readRule(sheet.cssRules[0]);
  });

  await test('B5 CSSStyleSheet.replaceSync', () => {
    if (typeof CSSStyleSheet.prototype.replaceSync !== 'function') return { status: 'SKIP', reason: 'replaceSync unsupported' };
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_RULE);
    return readRule(sheet.cssRules[0]);
  });

  await test('B6 CSSStyleSheet.replace', async () => {
    if (typeof CSSStyleSheet.prototype.replace !== 'function') return { status: 'SKIP', reason: 'replace unsupported' };
    const sheet = new CSSStyleSheet();
    await sheet.replace(CSS_RULE);
    return readRule(sheet.cssRules[0]);
  });

  await test('B7 CSSStyleRule rejects quoted generic family names', () => {
    const sheet = new CSSStyleSheet();
    sheet.insertRule('.myfp-quoted-generic { font-family: "ui-monospace", monospace; }', 0);
    const declaration = sheet.cssRules[0].style.getPropertyValue('font-family');
    return {
      pass: declaration.toLowerCase() === 'monospace',
      declaration,
    };
  });

  // C. <style> content mutation and DOM insertion APIs.
  await test('C1 connected style.textContent', () => {
    const style = document.createElement('style');
    root.appendChild(style);
    style.textContent = CSS_RULE;
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C2 Text.data setter', () => {
    const style = makeStyle('.myfp-probe { font-family: monospace; }');
    style.firstChild.data = CSS_RULE;
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C3 Text.appendData()', () => {
    const style = makeStyle('');
    const textNode = document.createTextNode(CSS_RULE);
    style.appendChild(textNode);
    textNode.appendData(' ');
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C4 Text.nodeValue setter', () => {
    const style = makeStyle('.myfp-probe { font-family: monospace; }');
    style.firstChild.nodeValue = CSS_RULE;
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C5 Element.innerHTML inserts style', () => {
    const host = makeElement();
    host.innerHTML = `<style>${CSS_RULE}</style>`;
    return readRule(host.querySelector('style').sheet.cssRules[0]);
  });

  await test('C6 Node.appendChild inserts style', () => {
    const host = makeElement();
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    host.appendChild(style);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C7 Node.insertBefore inserts style', () => {
    const host = makeElement();
    const marker = document.createElement('i');
    host.appendChild(marker);
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    host.insertBefore(style, marker);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C8 Node.replaceChild inserts style', () => {
    const host = makeElement();
    const oldNode = document.createElement('i');
    host.appendChild(oldNode);
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    host.replaceChild(style, oldNode);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C9 ParentNode.append inserts style', () => {
    const host = makeElement();
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    host.append(style);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C10 ParentNode.prepend inserts style', () => {
    const host = makeElement();
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    host.prepend(style);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C11 ParentNode.replaceChildren inserts style', () => {
    const host = makeElement();
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    host.replaceChildren(style);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C12 insertAdjacentHTML inserts style', () => {
    const host = makeElement();
    host.insertAdjacentHTML('beforeend', `<style>${CSS_RULE}</style>`);
    return readRule(host.querySelector('style').sheet.cssRules[0]);
  });

  await test('C13 insertAdjacentText writes style text', () => {
    const style = makeStyle('');
    style.insertAdjacentText('beforeend', CSS_RULE);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('C14 Range.insertNode inserts style', () => {
    const host = makeElement();
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(true);
    range.insertNode(style);
    return readRule(style.sheet.cssRules[0]);
  });

  // D. Linked stylesheets and @import. Blob URLs are same-origin and avoid external dependencies.
  await test('D1 dynamically inserted linked stylesheet', async () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = makeBlobUrl(CSS_RULE);
    const loaded = waitForLink(link);
    root.appendChild(link);
    await loaded;
    return readRule(link.sheet.cssRules[0]);
  });

  await test('D2 linked stylesheet href replacement', async () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = makeBlobUrl('.myfp-probe { color: rgb(1, 2, 3); }');
    let loaded = waitForLink(link);
    root.appendChild(link);
    await loaded;

    loaded = waitForLink(link);
    link.href = makeBlobUrl(CSS_RULE);
    await loaded;
    return readRule(link.sheet.cssRules[0]);
  });

  await test('D3 Document.styleSheets getter traverses linked sheets', async () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = makeBlobUrl(CSS_RULE);
    const loaded = waitForLink(link);
    root.appendChild(link);
    await loaded;
    const sheet = Array.from(document.styleSheets).find(item => item.ownerNode === link);
    if (!sheet) throw new Error('linked stylesheet not found in document.styleSheets');
    return readRule(sheet.cssRules[0]);
  });

  await test('D4 @import stylesheet', async () => {
    const importedUrl = makeBlobUrl(CSS_RULE);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = makeBlobUrl(`@import url("${importedUrl}");`);
    const loaded = waitForLink(link);
    root.appendChild(link);
    await loaded;
    const importRule = link.sheet.cssRules[0];
    if (!importRule?.styleSheet) throw new Error('@import CSSStyleSheet unavailable');
    return readRule(importRule.styleSheet.cssRules[0]);
  });

  // E. Shadow DOM and Declarative Shadow DOM.
  await test('E1 open ShadowRoot.innerHTML', () => {
    const host = makeElement();
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS_RULE}</style>`;
    return readRule(shadow.querySelector('style').sheet.cssRules[0]);
  });

  await test('E2 closed ShadowRoot.innerHTML', () => {
    const host = makeElement();
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>${CSS_RULE}</style>`;
    return readRule(shadow.querySelector('style').sheet.cssRules[0]);
  });

  await test('E3 closed ShadowRoot observes later style insertions', async () => {
    const host = makeElement();
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    shadow.append(style);
    await wait(0);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('E4 ShadowRoot.append()', () => {
    const host = makeElement();
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    shadow.append(style);
    return readRule(style.sheet.cssRules[0]);
  });

  await test('E5 Element.setHTMLUnsafe() creates DSD (immediate + after MutationObserver)', async () => {
    if (typeof Element.prototype.setHTMLUnsafe !== 'function') {
      return { status: 'SKIP', reason: 'setHTMLUnsafe unsupported' };
    }

    // Use a nested element as the DSD host, matching the real setHTMLUnsafe parsing path.
    const container = makeElement();
    container.setHTMLUnsafe(`
      <section id="myfp-dsd-host">
        <template shadowrootmode="open">
          <style>
            .probe {
              font-family: "${PROBE}", monospace;
            }
          </style>
          <span class="probe">DSD font probe</span>
        </template>
      </section>
    `);

    const host = container.querySelector('#myfp-dsd-host');
    const shadow = host?.shadowRoot;
    const style = shadow?.querySelector('style');
    const probe = shadow?.querySelector('.probe');

    if (!shadow || !style || !probe) {
      return {
        pass: false,
        shadowRootCreated: !!shadow,
        styleFound: !!style,
        probeFound: !!probe,
      };
    }

    const readResult = () => {
      const rule = style.sheet?.cssRules?.[0];
      const declaration = rule?.style.getPropertyValue('font-family') ?? null;
      const cssText = rule?.style.cssText ?? null;
      const computed = getComputedStyle(probe).fontFamily;
      const joined = `${declaration ?? ''} ${cssText ?? ''} ${computed ?? ''}`.toLowerCase();

      return {
        pass: !!declaration && !joined.includes(PROBE.toLowerCase()) && joined.includes('monospace'),
        declaration,
        cssText,
        computed: computed || null,
      };
    };

    const immediate = readResult();

    // setTimeout(0) allows queued MutationObserver callbacks to run before the second read.
    await wait(0);

    const afterMutationObserver = readResult();

    return {
      // Both reads must be clean: a transient leak before observer delivery is still a regression.
      pass: immediate.pass && afterMutationObserver.pass,
      shadowRootCreated: true,
      styleFound: true,
      probeFound: true,
      declaration: afterMutationObserver.declaration,
      cssText: afterMutationObserver.cssText,
      computed: afterMutationObserver.computed,
      immediate,
      afterMutationObserver,
    };
  });

  await test('E6 ShadowRoot.setHTMLUnsafe() creates nested DSD', () => {
    const host = makeElement();
    const outer = host.attachShadow({ mode: 'open' });
    if (typeof outer.setHTMLUnsafe !== 'function') return { status: 'SKIP', reason: 'ShadowRoot.setHTMLUnsafe unsupported' };
    outer.setHTMLUnsafe(`<section><template shadowrootmode="open"><style>${CSS_RULE}</style></template></section>`);
    const nested = outer.querySelector('section')?.shadowRoot;
    if (!nested) throw new Error('Nested Declarative ShadowRoot was not created');
    return readRule(nested.querySelector('style').sheet.cssRules[0]);
  });

  // F. CSSOM deletion must revoke stale Web Font exemptions.
  await test('F1 deleteRule revokes Web Font exemption', () => {
    if (!('adoptedStyleSheets' in Document.prototype) || typeof CSSStyleSheet.prototype.replaceSync !== 'function') {
      return { status: 'SKIP', reason: 'Constructed/adopted stylesheets unsupported' };
    }
    const family = `__myfp_deleted_${Date.now()}`;
    const sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    sheet.replaceSync(`@font-face { font-family: "${family}"; src: url(data:font/woff2;base64,d09GMgABAAAAAA==); }`);

    const style = makeStyle(`.myfp-delete-probe { font-family: "${family}", monospace; }`);
    const before = style.sheet.cssRules[0].style.getPropertyValue('font-family');
    sheet.deleteRule(0);
    const after = style.sheet.cssRules[0].style.getPropertyValue('font-family');

    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet);
    return {
      pass: before.toLowerCase().includes(family.toLowerCase()) &&
        !after.toLowerCase().includes(family.toLowerCase()),
      before,
      after,
    };
  });

  // G. Detached constructed stylesheets must not grant a Web Font exemption.
  await test('G1 detached stylesheet does not register Web Fonts', () => {
    const family = `__myfp_detached_${Date.now()}`;
    const sheet = new CSSStyleSheet();
    sheet.insertRule(`@font-face { font-family: "${family}"; src: url(data:font/woff2;base64,d09GMgABAAAAAA==); }`, 0);

    const style = makeStyle(`.myfp-detached-probe { font-family: "${family}", monospace; }`);
    const usage = style.sheet.cssRules[0].style.getPropertyValue('font-family');
    return {
      pass: !usage.toLowerCase().includes(family.toLowerCase()),
      usage
    };
  });

  // H. Adoption must discover rules created before the stylesheet was attached.
  await test('H1 adoptedStyleSheets registers existing Web Fonts', () => {
    if (!('adoptedStyleSheets' in Document.prototype) || typeof CSSStyleSheet.prototype.replaceSync !== 'function') {
      return { status: 'SKIP', reason: 'Constructed/adopted stylesheets unsupported' };
    }
    const family = `__myfp_adopted_${Date.now()}`;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`@font-face { font-family: "${family}"; src: url(data:font/woff2;base64,d09GMgABAAAAAA==); }`);
    document.adoptedStyleSheets.push(sheet);

    const style = makeStyle(`.myfp-adopted-probe { font-family: "${family}", monospace; }`);
    const usage = style.sheet.cssRules[0].style.getPropertyValue('font-family');
    document.adoptedStyleSheets.splice(document.adoptedStyleSheets.indexOf(sheet), 1);
    return {
      pass: usage.toLowerCase().includes(family.toLowerCase()),
      usage
    };
  });

  // I. Wait for MutationObserver delivery, then recheck a late-added style source.
  await test('I1 late-inserted style subtree (final state)', async () => {
    const host = makeElement();
    await nextFrame();
    const style = document.createElement('style');
    style.textContent = CSS_RULE;
    host.appendChild(style);
    await nextFrame();
    return readRule(style.sheet.cssRules[0]);
  });

  // J. Inline style attributes created by HTML parsing and fragment insertion.
  const inlineHTML = `<span class="myfp-inline-probe" style="font-family: &quot;${PROBE}&quot;, monospace">inline probe</span>`;

  await test('J1 Element.innerHTML filters parsed inline styles immediately', () => {
    const host = makeElement();
    host.innerHTML = inlineHTML;
    const element = host.querySelector('.myfp-inline-probe');
    return checkFontValue(element?.style, element);
  });

  await test('J2 insertAdjacentHTML filters parsed inline styles immediately', () => {
    const host = makeElement();
    host.insertAdjacentHTML('beforeend', inlineHTML);
    const element = host.querySelector('.myfp-inline-probe');
    return checkFontValue(element?.style, element);
  });

  await test('J3 DOMParser filters detached HTML inline styles', () => {
    const parsed = new DOMParser().parseFromString(inlineHTML, 'text/html');
    const element = parsed.querySelector('.myfp-inline-probe');
    const detached = checkFontValue(element?.style, null);
    root.appendChild(element);
    const inserted = checkFontValue(element?.style, element);
    return {
      pass: detached.pass && inserted.pass,
      detached,
      inserted,
    };
  });

  await test('J4 Range.createContextualFragment filters inline styles immediately', () => {
    if (typeof Range.prototype.createContextualFragment !== 'function') {
      return { status: 'SKIP', reason: 'createContextualFragment unsupported' };
    }
    const host = makeElement();
    const range = document.createRange();
    range.selectNodeContents(host);
    const fragment = range.createContextualFragment(inlineHTML);
    const element = fragment.querySelector('.myfp-inline-probe');
    const detached = checkFontValue(element?.style, null);
    host.appendChild(fragment);
    const inserted = checkFontValue(element?.style, element);
    return {
      pass: detached.pass && inserted.pass,
      detached,
      inserted,
    };
  });

  await test('J5 setHTMLUnsafe filters parsed inline styles immediately', () => {
    if (typeof Element.prototype.setHTMLUnsafe !== 'function') {
      return { status: 'SKIP', reason: 'setHTMLUnsafe unsupported' };
    }
    const host = makeElement();
    host.setHTMLUnsafe(inlineHTML);
    const element = host.querySelector('.myfp-inline-probe');
    return checkFontValue(element?.style, element);
  });

  await test('J6 appendChild filters style attributes before insertion', () => {
    const host = makeElement();
    const element = document.createElement('span');
    const attribute = document.createAttribute('style');
    attribute.value = `font-family: ${PROBE_LIST};`;
    element.setAttributeNode(attribute);
    host.appendChild(element);
    return checkFontValue(element.style, element);
  });

  await test('J7 ParentNode.append filters style attributes before insertion', () => {
    const host = makeElement();
    const element = document.createElement('span');
    const attribute = document.createAttribute('style');
    attribute.value = `font-family: ${PROBE_LIST};`;
    element.setAttributeNode(attribute);
    host.append(element);
    return checkFontValue(element.style, element);
  });

  await test('J8 Range.insertNode filters style attributes before insertion', () => {
    const host = makeElement();
    const element = document.createElement('span');
    const attribute = document.createAttribute('style');
    attribute.value = `font-family: ${PROBE_LIST};`;
    element.setAttributeNode(attribute);
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(false);
    range.insertNode(element);
    return checkFontValue(element.style, element);
  });

  await test('J9 Element.outerHTML filters parsed inline styles immediately', () => {
    const marker = makeElement('i');
    marker.outerHTML = inlineHTML;
    const element = root.querySelector('.myfp-inline-probe');
    return checkFontValue(element?.style, element);
  });

  await test('J10 template.content insertion filters inline styles', () => {
    const host = makeElement();
    const template = document.createElement('template');
    template.innerHTML = inlineHTML;
    const element = template.content.querySelector('.myfp-inline-probe');
    host.append(template.content);
    return checkFontValue(element?.style, element);
  });

  await test('J11 ShadowRoot.innerHTML filters inline styles', () => {
    const host = makeElement();
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = inlineHTML;
    const element = shadow.querySelector('.myfp-inline-probe');
    return checkFontValue(element?.style, element);
  });

  await test('J12 closed ShadowRoot.innerHTML filters inline styles', () => {
    const host = makeElement();
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = inlineHTML;
    const element = shadow.querySelector('.myfp-inline-probe');
    return checkFontValue(element?.style, element);
  });

  await test('J13 ShadowRoot.setHTMLUnsafe filters inline styles', () => {
    const host = makeElement();
    const shadow = host.attachShadow({ mode: 'open' });
    if (typeof shadow.setHTMLUnsafe !== 'function') {
      return { status: 'SKIP', reason: 'ShadowRoot.setHTMLUnsafe unsupported' };
    }
    shadow.setHTMLUnsafe(inlineHTML);
    const element = shadow.querySelector('.myfp-inline-probe');
    return checkFontValue(element?.style, element);
  });

  // K. SVG font-family presentation attributes.
  await test('K1 SVG setAttribute filters font-family immediately', () => {
    const { svg, text } = makeSvgText();
    root.appendChild(svg);
    text.setAttribute('font-family', PROBE_LIST);
    return checkSvgFontFamily(text);
  });

  await test('K2 SVG setAttributeNS filters font-family immediately', () => {
    const { svg, text } = makeSvgText();
    root.appendChild(svg);
    text.setAttributeNS(null, 'font-family', PROBE_LIST);
    return checkSvgFontFamily(text);
  });

  await test('K3 SVG setAttributeNode filters font-family', () => {
    const { svg, text } = makeSvgText();
    const attribute = document.createAttribute('font-family');
    attribute.value = PROBE_LIST;
    text.setAttributeNode(attribute);
    root.appendChild(svg);
    return checkSvgFontFamily(text);
  });

  await test('K4 attached SVG Attr.value changes are filtered immediately', () => {
    const { svg, text } = makeSvgText();
    root.appendChild(svg);
    text.setAttribute('font-family', 'monospace');
    text.getAttributeNode('font-family').value = PROBE_LIST;
    return checkSvgFontFamily(text);
  });

  await test('K5 SVG inserted through innerHTML is filtered', () => {
    const host = makeElement();
    host.innerHTML = `<svg xmlns="${SVG_NS}"><text font-family="${PROBE_LIST.replaceAll('"', '&quot;')}"></text></svg>`;
    return checkSvgFontFamily(host.querySelector('svg text'));
  });

  await test('K6 DOMParser filters detached SVG XML attributes', () => {
    const parsed = new DOMParser().parseFromString(
      `<svg xmlns="${SVG_NS}"><text font-family="${PROBE_LIST.replaceAll('"', '&quot;')}"/></svg>`,
      'image/svg+xml'
    );
    return checkSvgFontFamily(parsed.querySelector('text'), false);
  });

  await test('K7 Range.createContextualFragment filters SVG attributes', () => {
    const host = makeElement();
    const range = document.createRange();
    range.selectNodeContents(host);
    const fragment = range.createContextualFragment(
      `<svg xmlns="${SVG_NS}"><text font-family="${PROBE_LIST.replaceAll('"', '&quot;')}"></text></svg>`
    );
    return checkSvgFontFamily(fragment.querySelector('text'), false);
  });

  await test('K8 appended SVG subtree filters attributes before insertion', () => {
    const { svg, text } = makeSvgText();
    const attribute = document.createAttribute('font-family');
    attribute.value = PROBE_LIST;
    text.attributes.setNamedItem(attribute);
    root.appendChild(svg);
    return checkSvgFontFamily(text);
  });

  await test('K9 MutationObserver filters SVG NamedNodeMap changes', async () => {
    const { svg, text } = makeSvgText();
    root.appendChild(svg);
    const attribute = document.createAttribute('font-family');
    attribute.value = PROBE_LIST;
    text.attributes.setNamedItem(attribute);
    await wait(0);
    return checkSvgFontFamily(text);
  });

  await test('K10 SVG parsed inside template.content is filtered on insertion', () => {
    const template = document.createElement('template');
    template.innerHTML = `<svg xmlns="${SVG_NS}"><text font-family="${PROBE_LIST.replaceAll('"', '&quot;')}"></text></svg>`;
    const text = template.content.querySelector('text');
    root.appendChild(template.content);
    return checkSvgFontFamily(text);
  });

  await test('K11 SVG restores a Web Font declared after first use', () => {
    const family = `__myfp_svg_webfont_${Date.now()}`;
    const { svg, text } = makeSvgText();
    root.appendChild(svg);
    text.setAttribute('font-family', `"${family}", monospace`);
    const before = text.getAttribute('font-family');

    makeStyle(`@font-face { font-family: "${family}"; src: url(data:font/woff2;base64,d09GMgABAAAAAA==); }`);
    const after = text.getAttribute('font-family');
    return {
      pass: !before.toLowerCase().includes(family.toLowerCase()) &&
        after.toLowerCase().includes(family.toLowerCase()),
      before,
      after,
    };
  });

  // L. SVG text measurement APIs must use the filtered font, not the blocked family.
  const makeMetricText = (fontFamily) => {
    const { svg, text } = makeSvgText();
    svg.setAttribute('width', '500');
    svg.setAttribute('height', '100');
    text.setAttribute('x', '0');
    text.setAttribute('y', '60');
    text.setAttribute('font-size', '32');
    text.textContent = 'Hamburgefontsiv 0123456789';
    text.setAttribute('font-family', fontFamily);
    root.appendChild(svg);
    return text;
  };

  const compareMetric = (read) => {
    const filtered = makeMetricText(PROBE_LIST);
    const baseline = makeMetricText('monospace');
    const familyCheck = checkSvgFontFamily(filtered);
    const actual = read(filtered);
    const expected = read(baseline);
    const metricsMatch = Object.keys(expected).every((key) =>
      typeof expected[key] === 'number'
        ? Math.abs(actual[key] - expected[key]) < 0.01
        : actual[key] === expected[key]
    );
    return {
      pass: familyCheck.pass && metricsMatch,
      familyCheck,
      metricsMatch,
      actual,
      expected,
    };
  };

  await test('L1 SVG getComputedTextLength/getSubStringLength use filtered font', () => {
    if (typeof SVGTextContentElement === 'undefined' ||
        typeof SVGTextContentElement.prototype.getComputedTextLength !== 'function' ||
        typeof SVGTextContentElement.prototype.getSubStringLength !== 'function') {
      return { status: 'SKIP', reason: 'SVG text measurement APIs unsupported' };
    }
    return compareMetric((text) => ({
      length: text.getComputedTextLength(),
      substringLength: text.getSubStringLength(0, text.textContent.length),
    }));
  });

  await test('L2 SVG getBBox/getExtentOfChar use filtered font', () => {
    if (typeof SVGGraphicsElement === 'undefined' ||
        typeof SVGGraphicsElement.prototype.getBBox !== 'function' ||
        typeof SVGTextContentElement === 'undefined' ||
        typeof SVGTextContentElement.prototype.getExtentOfChar !== 'function') {
      return { status: 'SKIP', reason: 'SVG geometry APIs unsupported' };
    }
    return compareMetric((text) => {
      const box = text.getBBox();
      const extent = text.getExtentOfChar(0);
      return {
        x: box.x, y: box.y, width: box.width, height: box.height,
        charX: extent.x, charY: extent.y, charWidth: extent.width, charHeight: extent.height,
      };
    });
  });

  await test('L3 SVG character positions and rotation use filtered font', () => {
    if (typeof SVGTextContentElement === 'undefined' ||
        typeof SVGTextContentElement.prototype.getStartPositionOfChar !== 'function' ||
        typeof SVGTextContentElement.prototype.getEndPositionOfChar !== 'function' ||
        typeof SVGTextContentElement.prototype.getRotationOfChar !== 'function') {
      return { status: 'SKIP', reason: 'SVG character geometry APIs unsupported' };
    }
    return compareMetric((text) => {
      const start = text.getStartPositionOfChar(0);
      const end = text.getEndPositionOfChar(0);
      return {
        startX: start.x, startY: start.y,
        endX: end.x, endY: end.y,
        rotation: text.getRotationOfChar(0),
      };
    });
  });

  // N. CSS custom properties may resolve to a blocked system-font family.
  const checkResolvedFont = (element, declaration = '') => {
    const computed = getComputedStyle(element).fontFamily;
    const normalized = computed.toLowerCase();
    return {
      pass: !!computed &&
        !normalized.includes(PROBE.toLowerCase()) &&
        normalized.includes('monospace'),
      declaration,
      computed,
    };
  };

  await test('N1 inline custom property cannot bypass font-family filtering', () => {
    const element = makeElement();
    element.style.setProperty('--myfp-font-probe', `"${PROBE}"`);
    element.style.setProperty('font-family', 'var(--myfp-font-probe), monospace');
    return checkResolvedFont(
      element,
      element.style.getPropertyValue('font-family')
    );
  });

  await test('N2 inherited custom property cannot bypass stylesheet filtering', () => {
    const parent = makeElement();
    parent.style.setProperty('--myfp-font-probe', `"${PROBE}"`);
    const child = document.createElement('span');
    child.className = 'myfp-custom-font-probe';
    parent.appendChild(child);
    const style = makeStyle(
      '.myfp-custom-font-probe { font-family: var(--myfp-font-probe), monospace; }'
    );
    const rule = style.sheet.cssRules[0];
    return checkResolvedFont(child, rule.style.getPropertyValue('font-family'));
  });

  await test('N3 var() fallback cannot bypass font-family filtering', () => {
    const element = makeElement();
    element.style.setProperty(
      'font-family',
      `var(--myfp-missing-font, "${PROBE}"), monospace`
    );
    return checkResolvedFont(
      element,
      element.style.getPropertyValue('font-family')
    );
  });

  // O. Legacy HTML <font face> presentational hints.
  const checkLegacyFontFace = (element) => {
    const declaration = element?.getAttribute('face') ?? '';
    const computed = element ? getComputedStyle(element).fontFamily : '';
    const joined = `${declaration} ${computed}`.toLowerCase();
    return {
      pass: !!declaration &&
        !joined.includes(PROBE.toLowerCase()) &&
        declaration.toLowerCase().includes('monospace') &&
        computed.toLowerCase().includes('monospace'),
      declaration,
      computed,
    };
  };

  await test('O1 HTMLFontElement.face filters legacy font-family immediately', () => {
    const element = makeElement('font');
    element.face = PROBE_LIST;
    return checkLegacyFontFace(element);
  });

  await test('O2 setAttribute(face) filters legacy font-family immediately', () => {
    const element = makeElement('font');
    element.setAttribute('face', PROBE_LIST);
    return checkLegacyFontFace(element);
  });

  await test('O3 setAttributeNode(face) filters before insertion', () => {
    const element = document.createElement('font');
    const attribute = document.createAttribute('face');
    attribute.value = PROBE_LIST;
    element.setAttributeNode(attribute);
    root.appendChild(element);
    return checkLegacyFontFace(element);
  });

  await test('O4 HTML parsing filters legacy font face attributes', () => {
    const host = makeElement();
    host.innerHTML = `<font face="${PROBE_LIST.replaceAll('"', '&quot;')}">legacy probe</font>`;
    return checkLegacyFontFace(host.querySelector('font'));
  });

  await test('O5 DOMParser filters detached legacy font face attributes', () => {
    const parsed = new DOMParser().parseFromString(
      `<font face="${PROBE_LIST.replaceAll('"', '&quot;')}">legacy probe</font>`,
      'text/html'
    );
    const element = parsed.querySelector('font');
    const declaration = element?.getAttribute('face') ?? '';
    const detached = {
      pass: !!declaration &&
        !declaration.toLowerCase().includes(PROBE.toLowerCase()) &&
        declaration.toLowerCase().includes('monospace'),
      declaration,
    };
    root.appendChild(element);
    const inserted = checkLegacyFontFace(element);
    return {
      pass: detached.pass && inserted.pass,
      detached,
      inserted,
    };
  });

  await test('O6 attached Attr.value changes filter legacy font face immediately', () => {
    const element = makeElement('font');
    element.setAttribute('face', 'monospace');
    element.getAttributeNode('face').value = PROBE_LIST;
    return checkLegacyFontFace(element);
  });

  await test('O7 legacy font face restores a Web Font declared after first use', () => {
    const family = `__myfp_legacy_webfont_${Date.now()}`;
    const element = makeElement('font');
    element.face = `"${family}", monospace`;
    const before = element.getAttribute('face');

    makeStyle(`@font-face { font-family: "${family}"; src: url(data:font/woff2;base64,d09GMgABAAAAAA==); }`);
    const after = element.getAttribute('face');
    return {
      pass: !before.toLowerCase().includes(family.toLowerCase()) &&
        after.toLowerCase().includes(family.toLowerCase()),
      before,
      after,
    };
  });

  // P. Web Animations API font-family keyframes.
  const checkAnimatedFont = (element) => {
    const computed = getComputedStyle(element).fontFamily;
    const normalized = computed.toLowerCase();
    return {
      pass: !!computed &&
        !normalized.includes(PROBE.toLowerCase()) &&
        normalized.includes('monospace'),
      computed,
    };
  };

  const fontKeyframes = [
    { fontFamily: PROBE_LIST, offset: 0 },
    { fontFamily: PROBE_LIST, offset: 1 },
  ];

  await test('P1 Element.animate filters font-family keyframes', async () => {
    if (typeof Element.prototype.animate !== 'function') {
      return { status: 'SKIP', reason: 'Web Animations Element.animate unsupported' };
    }
    const element = makeElement();
    const animation = element.animate(fontKeyframes, {
      duration: 1000,
      fill: 'both',
    });
    try {
      animation.pause();
      await animation.ready;
      animation.currentTime = 500;
      return checkAnimatedFont(element);
    } finally {
      animation.cancel();
    }
  });

  await test('P2 KeyframeEffect.setKeyframes filters font-family', async () => {
    if (typeof KeyframeEffect === 'undefined' ||
        typeof KeyframeEffect.prototype.setKeyframes !== 'function' ||
        typeof Animation === 'undefined') {
      return { status: 'SKIP', reason: 'KeyframeEffect API unsupported' };
    }
    const element = makeElement();
    const effect = new KeyframeEffect(element, [], {
      duration: 1000,
      fill: 'both',
    });
    const animation = new Animation(effect, document.timeline);
    try {
      animation.pause();
      await animation.ready;
      effect.setKeyframes(fontKeyframes);
      animation.currentTime = 500;
      return checkAnimatedFont(element);
    } finally {
      animation.cancel();
    }
  });

  await test('P3 KeyframeEffect constructor filters initial font-family keyframes', async () => {
    if (typeof KeyframeEffect === 'undefined' || typeof Animation === 'undefined') {
      return { status: 'SKIP', reason: 'KeyframeEffect API unsupported' };
    }
    const element = makeElement();
    const effect = new KeyframeEffect(element, fontKeyframes, {
      duration: 1000,
      fill: 'both',
    });
    const animation = new Animation(effect, document.timeline);
    try {
      animation.pause();
      await animation.ready;
      animation.currentTime = 500;
      return checkAnimatedFont(element);
    } finally {
      animation.cancel();
    }
  });

  await test('P4 Element.animate filters property-indexed fontFamily keyframes', async () => {
    if (typeof Element.prototype.animate !== 'function') {
      return { status: 'SKIP', reason: 'Web Animations Element.animate unsupported' };
    }
    const element = makeElement();
    const animation = element.animate({
      fontFamily: [PROBE_LIST, PROBE_LIST],
    }, {
      duration: 1000,
      fill: 'both',
    });
    try {
      animation.pause();
      await animation.ready;
      animation.currentTime = 500;
      return checkAnimatedFont(element);
    } finally {
      animation.cancel();
    }
  });

  await test('P5 Element.animate filters font shorthand keyframes', async () => {
    if (typeof Element.prototype.animate !== 'function') {
      return { status: 'SKIP', reason: 'Web Animations Element.animate unsupported' };
    }
    const element = makeElement();
    const shorthand = `32px "${PROBE}", monospace`;
    const animation = element.animate([
      { font: shorthand, offset: 0 },
      { font: shorthand, offset: 1 },
    ], {
      duration: 1000,
      fill: 'both',
    });
    try {
      animation.pause();
      await animation.ready;
      animation.currentTime = 500;
      return checkAnimatedFont(element);
    } finally {
      animation.cancel();
    }
  });

  // Allow pending mutation/load callbacks to settle before cleanup.
  await wait(50);
  const passed = results.filter(item => item.status === 'PASS').length;
  const failed = results.filter(item => item.status === 'FAIL' || item.status === 'ERROR');
  const skipped = results.filter(item => item.status === 'SKIP');

  console.group(`my-fingerprint css.ts regression: ${passed}/${results.length} passed`);
  console.table(results.map(({ name, status, declaration, cssText, computed, immediate, afterMutationObserver, shadowRootCreated, styleFound, probeFound, reason, error }) => ({
    test: name,
    status,
    declaration,
    computed,
    immediateDeclaration: immediate?.declaration,
    immediateComputed: immediate?.computed,
    finalDeclaration: afterMutationObserver?.declaration,
    finalComputed: afterMutationObserver?.computed,
    cssText,
    shadowRootCreated,
    styleFound,
    probeFound,
    reason,
    error: error ? error.split('\n')[0] : undefined,
  })));
  if (failed.length) console.error('Failed tests:', failed);
  if (skipped.length) console.warn('Skipped tests:', skipped);
  console.groupEnd();

  for (const url of objectUrls) URL.revokeObjectURL(url);
  root.remove();

  return {
    summary: { total: results.length, passed, failed: failed.length, skipped: skipped.length },
    results,
  };
})();
