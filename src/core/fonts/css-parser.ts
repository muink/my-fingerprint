/**
 * Remove CSS comments without touching comment-like text inside strings.
 */
export function stripCssComments(value: string): string {
  let result = '';
  let quote = '';
  let escaped = false;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];

    if (escaped) {
      result += char;
      escaped = false;
    } else if (char === '\\') {
      result += char;
      escaped = true;
    } else if (quote) {
      result += char;
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      result += char;
      quote = char;
    } else if (char === '/' && value[i + 1] === '*') {
      const end = value.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 1;
    } else {
      result += char;
    }
  }

  return result;
}

/**
 * Split a CSS comma-separated list without splitting inside strings or functions.
 */
export function splitCssList(value: string): string[] {
  value = stripCssComments(value);
  const parts: string[] = [];
  let start = 0;
  let quote = '';
  let escaped = false;
  let depth = 0;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];

    if (escaped) {
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth++;
    } else if (char === ')') {
      depth = Math.max(0, depth - 1);
    } else if (char === ',' && depth === 0) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }

  parts.push(value.slice(start).trim());
  return parts;
}

/**
 * Keep only allowlisted local() font sources while preserving URL and other sources.
 */
export function filterLocalFontSources(source: string, allowSet: ReadonlySet<string>): string {
  const normalized = stripCssComments(source);
  if (!/local\(/i.test(normalized)) return source;

  const kept = splitCssList(normalized).filter((part) => {
    if (!/^local\(/i.test(part)) return true;

    const match = /^local\(\s*(['"]?)(.+?)\1\s*\)$/i.exec(part);
    if (!match) return false;
    return allowSet.has(match[2].trim().toLowerCase());
  });

  return kept.length > 0 ? kept.join(', ') : 'local("")';
}
