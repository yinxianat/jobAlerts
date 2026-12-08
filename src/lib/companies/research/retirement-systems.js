/**
 * Catalog of known public retirement systems (P2-3 "Pension", SEC-P2-1 (c), SEC-P2-2). Pure data.
 * - `names`: how a quote may name the system. A pension claim's evidence must contain "pension" or one
 *   of these (whole words, case-insensitive).
 * - `hosts`: the system's own sites. A page on one of these hosts (or a subdomain of it) is an
 *   authoritative source for a company's pension, even when the host isn't .gov (CalSTRS, LACERA…).
 * Hosts were taken from each system's public site name (2026-12-03); they're compared on a dot
 * boundary, so `calpers.ca.gov.evil.example` never matches `calpers.ca.gov`.
 */

/** @type {ReadonlyArray<Readonly<{id:string, label:string, names:readonly string[], hosts:readonly string[], federal?:boolean}>>} */
export const RETIREMENT_SYSTEMS = Object.freeze([
  { id: "FERS", label: "FERS", names: ["FERS", "Federal Employees Retirement System"], hosts: ["opm.gov"], federal: true },
  { id: "CSRS", label: "CSRS", names: ["CSRS", "Civil Service Retirement System"], hosts: ["opm.gov"], federal: true },
  { id: "CALPERS", label: "CalPERS", names: ["CalPERS", "California Public Employees' Retirement System", "California Public Employees Retirement System"], hosts: ["calpers.ca.gov"] },
  { id: "CALSTRS", label: "CalSTRS", names: ["CalSTRS", "California State Teachers' Retirement System", "California State Teachers Retirement System"], hosts: ["calstrs.com"] },
  { id: "UCRP", label: "UC Retirement Plan", names: ["UCRP", "UC Retirement Plan", "University of California Retirement Plan"], hosts: ["ucnet.universityofcalifornia.edu"] },
  { id: "LACERA", label: "LACERA", names: ["LACERA", "Los Angeles County Employees Retirement Association"], hosts: ["lacera.com", "lacera.gov"] },
  { id: "SFERS", label: "SFERS", names: ["SFERS", "San Francisco Employees' Retirement System", "San Francisco Employees Retirement System"], hosts: ["mysfers.org", "sfers.org"] },
  { id: "NYSLRS", label: "NYSLRS", names: ["NYSLRS", "New York State and Local Retirement System"], hosts: ["osc.ny.gov", "osc.state.ny.us"] },
  { id: "NYSTRS", label: "NYSTRS", names: ["NYSTRS", "New York State Teachers' Retirement System", "New York State Teachers Retirement System"], hosts: ["nystrs.org"] },
  { id: "NYCERS", label: "NYCERS", names: ["NYCERS", "New York City Employees' Retirement System", "New York City Employees Retirement System"], hosts: ["nycers.org"] },
  { id: "TRS_TX", label: "TRS (Texas)", names: ["Teacher Retirement System of Texas", "TRS of Texas"], hosts: ["trs.texas.gov"] },
  { id: "ERS_TX", label: "ERS (Texas)", names: ["Employees Retirement System of Texas", "ERS of Texas"], hosts: ["ers.texas.gov"] },
  { id: "TMRS", label: "TMRS", names: ["TMRS", "Texas Municipal Retirement System"], hosts: ["tmrs.com"] },
  { id: "TCDRS", label: "TCDRS", names: ["TCDRS", "Texas County & District Retirement System", "Texas County and District Retirement System"], hosts: ["tcdrs.org"] },
  { id: "FRS", label: "Florida Retirement System", names: ["Florida Retirement System"], hosts: ["myfrs.com", "frs.fl.gov"] },
  { id: "OPERS", label: "OPERS", names: ["OPERS", "Ohio Public Employees Retirement System"], hosts: ["opers.org"] },
  { id: "STRS_OH", label: "STRS Ohio", names: ["STRS Ohio", "State Teachers Retirement System of Ohio"], hosts: ["strsoh.org"] },
  { id: "PSERS", label: "PSERS", names: ["PSERS", "Public School Employees' Retirement System", "Public School Employees Retirement System"], hosts: ["psers.pa.gov"] },
  { id: "SERS_PA", label: "SERS (Pennsylvania)", names: ["Pennsylvania State Employees' Retirement System", "Pennsylvania State Employees Retirement System"], hosts: ["sers.pa.gov"] },
  { id: "TRS_IL", label: "TRS (Illinois)", names: ["Teachers' Retirement System of the State of Illinois", "TRS Illinois"], hosts: ["trsil.org"] },
  { id: "IMRF", label: "IMRF", names: ["IMRF", "Illinois Municipal Retirement Fund"], hosts: ["imrf.org"] },
  { id: "SURS", label: "SURS", names: ["SURS", "State Universities Retirement System"], hosts: ["surs.org"] },
  { id: "DRS_WA", label: "DRS (Washington)", names: ["Washington State Department of Retirement Systems", "PERS Plan 2", "PERS Plan 3"], hosts: ["drs.wa.gov"] },
  { id: "PERS_OR", label: "Oregon PERS", names: ["Oregon PERS", "Oregon Public Employees Retirement System"], hosts: ["oregon.gov"] },
  { id: "COPERA", label: "Colorado PERA", names: ["Colorado PERA", "Colorado Public Employees' Retirement Association", "PERA"], hosts: ["copera.org"] },
  { id: "MSRS", label: "MSRS", names: ["MSRS", "Minnesota State Retirement System"], hosts: ["msrs.state.mn.us"] },
  { id: "WRS", label: "Wisconsin Retirement System", names: ["Wisconsin Retirement System"], hosts: ["etf.wi.gov"] },
  { id: "VRS", label: "VRS", names: ["VRS", "Virginia Retirement System"], hosts: ["varetire.org"] },
  { id: "MSRA", label: "MSRA (Maryland)", names: ["Maryland State Retirement and Pension System"], hosts: ["sra.maryland.gov"] },
  { id: "NJ_PERS", label: "NJ PERS", names: ["New Jersey Public Employees' Retirement System", "NJ PERS"], hosts: ["nj.gov"] },
  { id: "MASS_SRB", label: "MSERS", names: ["Massachusetts State Employees' Retirement System", "Massachusetts State Retirement Board"], hosts: ["mass.gov"] },
  { id: "TRS_GENERIC", label: "TRS", names: ["Teachers' Retirement System", "Teachers Retirement System", "TRS"], hosts: [] },
  { id: "PERS_GENERIC", label: "PERS", names: ["Public Employees' Retirement System", "Public Employees Retirement System", "PERS"], hosts: [] },
].map((s) => Object.freeze({ ...s, names: Object.freeze(s.names), hosts: Object.freeze(s.hosts) })));

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NAME_PATTERNS = RETIREMENT_SYSTEMS.flatMap((s) => s.names.map((n) => ({ system: s, re: new RegExp(`(^|[^A-Za-z0-9])${escapeRe(n)}(?=$|[^A-Za-z0-9])`, "i") })));

/**
 * The catalog systems a text names (whole-word, case-insensitive).
 * @param {string} text
 * @returns {Array<{id:string, label:string}>} unique, in catalog order
 */
export function systemsNamedIn(text) {
  const s = String(text ?? "");
  const seen = new Map();
  for (const { system, re } of NAME_PATTERNS) if (!seen.has(system.id) && re.test(s)) seen.set(system.id, { id: system.id, label: system.label });
  return [...seen.values()];
}

/**
 * The catalog entry whose id, label or one of whose names equals `value` (case-insensitive), or null.
 * @param {string} value
 * @returns {object|null}
 */
export function findSystem(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v) return null;
  return RETIREMENT_SYSTEMS.find((s) => s.id.toLowerCase() === v || s.label.toLowerCase() === v || s.names.some((n) => n.toLowerCase() === v)) ?? null;
}

/**
 * Is this host one of a catalog system's own sites (exact, or a subdomain on a dot boundary)?
 * @param {string|null} host lowercase host
 * @returns {boolean}
 */
export function isRetirementSystemHost(host) {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (!h) return false;
  return RETIREMENT_SYSTEMS.some((s) => s.hosts.some((root) => h === root || h.endsWith(`.${root}`)));
}

/**
 * Words and names a pension quote may rest on: "pension" plus every catalog name (lowercase).
 * @returns {string[]}
 */
export function pensionKeywords() {
  return ["pension", "pensions", ...RETIREMENT_SYSTEMS.flatMap((s) => s.names.map((n) => n.toLowerCase()))];
}
