/**
 * F2 extract (company facts). One entry per claimed fact; verification (Backend-Research) binds each
 * `evidence` quote to the fetched document at `sourceUrl` (SEC-P2-1) and applies the pension rules.
 */
import { ENUMS } from "../../catalog/index.js";
import { array, defineSchema, object, oneOf, string } from "./dsl.js";

export const FACT_FIELDS = Object.freeze(["sector", "pension", "website", "hqCity", "hqState", "retirementSystem"]);

export default defineSchema({
  name: "company-facts",
  version: 1,
  root: object({
    facts: array(object({
      field: oneOf(FACT_FIELDS),
      value: string({ max: 200 }),
      evidence: string({ max: 300, nullable: true }),
      sourceUrl: string({ max: 2048, nullable: true }),
      confidence: oneOf(["high", "medium", "low"]),
    }), { max: 12 }),
  }),
  mock: { facts: [] },
  refine(value, errors) {
    value.facts.forEach((f, i) => {
      if (f.field === "sector" && !ENUMS.Sector.includes(f.value)) errors.push(`$.facts[${i}].value: not a Sector`);
      if (f.field === "pension" && !ENUMS.PensionStatus.includes(f.value)) errors.push(`$.facts[${i}].value: not a PensionStatus`);
    });
  },
});
