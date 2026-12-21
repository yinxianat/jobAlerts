/**
 * A tiny schema DSL that produces both the JSON schema sent as `output_config.format` and the
 * hand-written validator (P2-2), so the two can't drift. The JSON schema uses only the subset that
 * structured outputs accept (type, enum, anyOf with null, properties, required,
 * additionalProperties:false, items). Caps that subset can't express (string length, array length,
 * integer range) are enforced here: prose and arrays are truncated to their caps (server-side capping,
 * V1-27), while a wrong type, a value outside an enum or an out-of-range integer is an error, which
 * triggers the one repair retry.
 */

const nullable = (json) => ({ anyOf: [json, { type: "null" }] });

/**
 * @param {{max:number, nullable?:boolean}} options
 */
export function string({ max, nullable: canBeNull = false }) {
  return {
    json: canBeNull ? nullable({ type: "string" }) : { type: "string" },
    check(value, path, errors) {
      if (value === null && canBeNull) return null;
      if (typeof value !== "string") {
        errors.push(`${path}: expected a string`);
        return undefined;
      }
      const s = value.trim();
      return s.length > max ? s.slice(0, max) : s;
    },
  };
}

/**
 * @param {readonly string[]} values
 * @param {{nullable?:boolean, fallback?:string|null}} [options]
 */
export function oneOf(values, { nullable: canBeNull = false, fallback } = {}) {
  const allowed = new Set(values);
  return {
    json: canBeNull ? nullable({ type: "string", enum: [...values] }) : { type: "string", enum: [...values] },
    check(value, path, errors) {
      if (value === null && canBeNull) return null;
      // `fallback` (may be null): an unknown value becomes it instead of failing the whole output.
      if (!allowed.has(value) && fallback !== undefined) return fallback;
      if (!allowed.has(value)) {
        errors.push(`${path}: must be one of ${[...values].join(", ")}`);
        return undefined;
      }
      return value;
    },
  };
}

/**
 * @param {{min:number, max:number, clamp?:boolean}} range `clamp`: a number out of range (or not whole) is pulled
 *   into range instead of failing the whole output. For decorative values, where one odd number shouldn't cost a
 *   slow repair call (owner report 2026-12-18: sample stories sometimes failing).
 */
export function integer({ min, max, clamp = false }) {
  return {
    json: { type: "integer" },
    check(value, path, errors) {
      if (clamp && typeof value === "number" && Number.isFinite(value)) return Math.min(max, Math.max(min, Math.round(value)));
      if (!Number.isInteger(value) || value < min || value > max) {
        errors.push(`${path}: expected an integer from ${min} to ${max}`);
        return undefined;
      }
      return value;
    },
  };
}

/** A true/false flag; anything else reads as false (a decorative flag shouldn't cost a repair call). */
export function boolean() {
  return {
    json: { type: "boolean" },
    check(value) {
      return value === true;
    },
  };
}

/** @param {object} item @param {{max:number}} options */
export function array(item, { max }) {
  return {
    json: { type: "array", items: item.json },
    check(value, path, errors) {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected an array`);
        return undefined;
      }
      return value.slice(0, max).map((v, i) => item.check(v, `${path}[${i}]`, errors));
    },
  };
}

/** @param {Record<string, object>} props every property is required; no others are allowed */
export function object(props) {
  const keys = Object.keys(props);
  return {
    json: {
      type: "object",
      properties: Object.fromEntries(keys.map((k) => [k, props[k].json])),
      required: keys,
      additionalProperties: false,
    },
    check(value, path, errors) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        errors.push(`${path}: expected an object`);
        return undefined;
      }
      for (const k of Object.keys(value)) if (!(k in props)) errors.push(`${path}.${k}: unexpected property`);
      return Object.fromEntries(keys.map((k) => [k, props[k].check(value[k], `${path}.${k}`, errors)]));
    },
  };
}

/**
 * Build a schema module.
 * @param {{name:string, version:number, root:object, mock:object, refine?:(value:object, errors:string[])=>void}} spec
 * @returns {{name:string, version:number, jsonSchema:object, mock:object, validate:(json:unknown)=>({ok:true, value:object}|{ok:false, errors:string[]})}}
 */
export function defineSchema({ name, version, root, mock, refine }) {
  return Object.freeze({
    name,
    version,
    jsonSchema: root.json,
    mock,
    validate(json) {
      const errors = [];
      const value = root.check(json, "$", errors);
      if (!errors.length && refine) refine(value, errors);
      return errors.length ? { ok: false, errors: errors.slice(0, 20) } : { ok: true, value };
    },
  });
}
