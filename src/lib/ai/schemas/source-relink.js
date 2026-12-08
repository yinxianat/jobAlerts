/** F3 extract (find a fresh link): candidate hiring-page URLs, each probed by Backend-Research. */
import { array, defineSchema, object, string } from "./dsl.js";

export default defineSchema({
  name: "source-relink",
  version: 1,
  root: object({
    candidates: array(object({
      url: string({ max: 2048 }),
      reason: string({ max: 160 }),
      sourceUrl: string({ max: 2048, nullable: true }),
    }), { max: 5 }),
  }),
  mock: { candidates: [] },
});
