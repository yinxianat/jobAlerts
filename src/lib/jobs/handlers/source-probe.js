/**
 * `source.probe` handler: payload `{url}`. The result is the probe object itself (ok or not),
 * so the add-company card can show the reason and the "Add anyway" choice.
 */
import { WorkError } from "../queue.js";
import { probeSource } from "../../sources/probe.js";

/**
 * @param {{payload:object}} item
 * @param {{signal:AbortSignal}} ctx
 * @returns {Promise<object>} the probe result
 */
export async function sourceProbeHandler(item, ctx) {
  const url = item.payload?.url;
  if (typeof url !== "string") throw new WorkError("invalid_input", "Paste a link to check.", { retryable: false });
  return probeSource(url, { signal: ctx.signal });
}
