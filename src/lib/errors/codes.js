/**
 * The one registry of server error codes (decision 14, Brief v1 change 44). It merges:
 *   PLATFORM_CODES  (src/lib/errors/platform-codes.js, Platform)
 *   FEATURE_CODES   (src/lib/catalog/error-codes.js, Features)
 *   SOURCE_ERRORS   (src/lib/sources/errors.js, Features; a separate namespace, because a source
 *                    code such as `not_found` means something else there — accepted drift)
 * All three are pure modules imported statically (R2-24): a missing part is a startup error.
 */
import { PLATFORM_CODES } from "./platform-codes.js";
import { FEATURE_CODES } from "../catalog/error-codes.js";
import { SOURCE_ERRORS } from "../sources/errors.js";

function build() {
  const codes = {};
  const sourceCodes = {};
  const conflicts = [];
  const add = (owner, table) => {
    for (const [code, def] of Object.entries(table)) {
      if (codes[code] && codes[code].owner !== owner) conflicts.push(code);
      codes[code] = { status: def.status, message: def.message, owner };
    }
  };
  add("platform", PLATFORM_CODES);
  add("features", FEATURE_CODES);
  for (const [code, def] of Object.entries(SOURCE_ERRORS)) {
    sourceCodes[code] = { status: def.httpStatus, message: def.userMessage, sourceStatus: def.status ?? null };
  }
  return { codes, sourceCodes, conflicts };
}

const REGISTRY = build();

/**
 * The merged registry. Async for compatibility with its callers.
 * @returns {Promise<{codes:Record<string, {status:number, message:string, owner:string}>, sourceCodes:Record<string, {status:number, message:string, sourceStatus:string|null}>, conflicts:string[]}>}
 */
export async function loadErrorCodes() {
  return REGISTRY;
}

/**
 * Whether an API error code is declared (API codes or source codes, which flags and probe results carry).
 * @param {string} code
 * @returns {boolean}
 */
export function isDeclaredCode(code) {
  return Object.hasOwn(REGISTRY.codes, code) || Object.hasOwn(REGISTRY.sourceCodes, code);
}
