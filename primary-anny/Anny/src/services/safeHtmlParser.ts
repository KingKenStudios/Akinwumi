import * as cheerio from 'cheerio';

export const MAX_UNTRUSTED_HTML_BYTES = 1_000_000;

function containsUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

/**
 * Parse untrusted remote HTML only after applying strict resource and Unicode
 * bounds. This is defense-in-depth around the current Cheerio parser tree:
 * it does not replace the need to remove/upgrade vulnerable dependencies.
 */
export function loadSafeHtml(input: string) {
  if (typeof input !== 'string') {
    throw new TypeError('HTML input must be a string.');
  }
  const byteLength = new TextEncoder().encode(input).byteLength;
  if (byteLength > MAX_UNTRUSTED_HTML_BYTES) {
    throw new Error('HTML input exceeds the 1 MB parsing limit.');
  }
  if (containsUnpairedSurrogate(input)) {
    throw new Error('HTML input contains invalid Unicode surrogate sequences.');
  }
  return cheerio.load(input);
}
