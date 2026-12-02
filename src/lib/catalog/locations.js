/**
 * US states for location matching (profiles are US only, plan §11.1). Pure, no imports.
 */
export const US_STATES = Object.freeze({
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico",
  NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico",
});

/**
 * USPS code for a state given as a code or a full name.
 * @param {string|null|undefined} value
 * @returns {string|null}
 */
export function stateCode(value) {
  const v = String(value ?? "").trim();
  if (!v) return null;
  const upper = v.toUpperCase();
  if (US_STATES[upper]) return upper;
  const hit = Object.entries(US_STATES).find(([, name]) => name.toLowerCase() === v.toLowerCase());
  return hit ? hit[0] : null;
}

/**
 * Whether free-text posting location mentions a state (by code as a separate token, or name).
 * @param {string} text
 * @param {string} code USPS code
 * @returns {boolean}
 */
export function textMentionsState(text, code) {
  const t = String(text ?? "");
  if (new RegExp(`(?:^|[\\s,(/-])${code}(?:$|[\\s,)/-])`).test(t)) return true;
  const name = US_STATES[code];
  return Boolean(name) && new RegExp(`\\b${name}\\b`, "i").test(t);
}
