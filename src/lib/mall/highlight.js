/** Skill Mall sample stories: highlight key phrases in a story (2026-12-16). Pure; runs anywhere. */

/**
 * Split a story's text so each key phrase can be highlighted. Phrases are exact substrings (the server checks);
 * overlapping or missing ones are skipped.
 * @param {string} text
 * @param {string[]} phrases
 * @returns {Array<{text:string, key:boolean}>}
 */
export function highlightParts(text, phrases) {
  const spans = [];
  for (const p of phrases ?? []) {
    const at = p ? text.indexOf(p) : -1;
    if (at < 0 || spans.some(([a, b]) => at < b && a < at + p.length)) continue;
    spans.push([at, at + p.length]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  const out = [];
  let i = 0;
  for (const [a, b] of spans) {
    if (a > i) out.push({ text: text.slice(i, a), key: false });
    out.push({ text: text.slice(a, b), key: true });
    i = b;
  }
  if (i < text.length) out.push({ text: text.slice(i), key: false });
  return out;
}
