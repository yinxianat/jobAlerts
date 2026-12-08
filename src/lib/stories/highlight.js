/**
 * Split an AI draft field into plain, changed and claim segments for the polish panel (SB2-5).
 * Claims (amber) win over changes where they overlap. Matching is case-insensitive on exact words.
 * Pure; the panel renders the segments as React text (never HTML).
 */

function ranges(text, needle, kind, ref) {
  const out = [];
  if (!needle || needle.length < 2) return out;
  const hay = text.toLowerCase();
  const n = needle.toLowerCase();
  let at = hay.indexOf(n);
  while (at !== -1) {
    out.push({ start: at, end: at + n.length, kind, ref });
    at = hay.indexOf(n, at + n.length);
  }
  return out;
}

/**
 * @param {string|null} text a draft field
 * @param {{changes?:Array<{after:string}>, claims?:Array<{text:string}>}} marks
 * @returns {Array<{text:string, kind:"plain"|"change"|"claim", ref:number|null}>} `ref` is the index in
 *   `changes` or `claims`
 */
export function highlightSegments(text, { changes = [], claims = [] } = {}) {
  const value = String(text ?? "");
  if (!value) return [];
  const claimRanges = claims.flatMap((c, i) => ranges(value, c.text, "claim", i));
  const changeRanges = changes.flatMap((c, i) => ranges(value, c.after, "change", i));
  const picked = [];
  const overlaps = (r) => picked.some((p) => r.start < p.end && p.start < r.end);
  // Claims first, then longer changes first, so a whole changed sentence doesn't hide a claim.
  for (const r of [...claimRanges, ...changeRanges.sort((a, b) => b.end - b.start - (a.end - a.start))]) if (!overlaps(r)) picked.push(r);
  picked.sort((a, b) => a.start - b.start);
  const out = [];
  let pos = 0;
  for (const r of picked) {
    if (r.start > pos) out.push({ text: value.slice(pos, r.start), kind: "plain", ref: null });
    out.push({ text: value.slice(r.start, r.end), kind: r.kind, ref: r.ref });
    pos = r.end;
  }
  if (pos < value.length) out.push({ text: value.slice(pos), kind: "plain", ref: null });
  return out;
}
