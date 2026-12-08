/**
 * F1 extract (company search by name). The model proposes candidates; server code computes
 * `provenance`, `verified` and `jobCount`, which are deliberately NOT in this schema (SEC-P2-13).
 */
import { ENUMS } from "../../catalog/index.js";
import { US_STATE_CODES } from "../untrusted.js";
import { array, defineSchema, object, oneOf, string } from "./dsl.js";

export default defineSchema({
  name: "company-search",
  version: 1,
  root: object({
    candidates: array(object({
      name: string({ max: 120 }),
      website: string({ max: 500, nullable: true }),
      hqCity: string({ max: 80, nullable: true }),
      hqState: oneOf(US_STATE_CODES, { nullable: true }),
      sectorGuess: oneOf(ENUMS.Sector),
      hiringPageUrls: array(string({ max: 2048 }), { max: 5 }),
      usajobsAgencyCode: string({ max: 12, nullable: true }),
      whyThisOne: string({ max: 300 }),
      sourceUrls: array(string({ max: 2048 }), { max: 5 }),
    }), { max: 5 }),
  }),
  mock: { candidates: [] },
});
