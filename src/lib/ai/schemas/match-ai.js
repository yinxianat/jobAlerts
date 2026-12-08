/**
 * F6 AI borderline matching (fast tier). A dealbreaker counts only when its `quote` is a substring of
 * the posting's own text (SEC-P2-21); the caller checks that.
 */
import { array, defineSchema, integer, object, string } from "./dsl.js";

export default defineSchema({
  name: "match-ai",
  version: 1,
  root: object({
    fit: integer({ min: 0, max: 100 }),
    reasons: array(string({ max: 160 }), { max: 3 }),
    dealbreakers: array(object({ reason: string({ max: 160 }), quote: string({ max: 300 }) }), { max: 5 }),
  }),
  mock: { fit: 50, reasons: ["Mock judgment: partial overlap with your profile."], dealbreakers: [] },
});
