/**
 * F5 generic careers page extraction (fast tier). Every returned `url` must appear verbatim among the
 * page's extracted links or the caller drops it (V1-24); this schema only shapes and caps the reply.
 */
import { array, defineSchema, object, string } from "./dsl.js";

export default defineSchema({
  name: "generic-postings",
  version: 1,
  root: object({
    postings: array(object({
      title: string({ max: 200 }),
      url: string({ max: 2048 }),
      location: string({ max: 120, nullable: true }),
    }), { max: 200 }),
  }),
  mock: { postings: [] },
});
