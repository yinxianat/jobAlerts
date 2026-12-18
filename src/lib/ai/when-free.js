// Background AI calls that wait their turn. A user may have only a few AI calls running at once (budget.js), so a
// worker job that starts while the user is polishing a story, practising, or making another sample set would fail
// at once with ai_busy (owner report 2026-12-18: sample stories "sometimes not going well"). This waits and tries
// again while there is time, instead of failing the whole job.

import { runText } from "./client.js";
import { AiError } from "./errors.js";

const STEP_MS = 4000;

/**
 * `runText`, retried on ai_busy every few seconds while at least `needMs` is left before `deadlineAt`.
 * @param {Parameters<typeof runText>[0] & {deadlineAt:number}} input
 * @param {{needMs?:number, sleep?:(ms:number, signal?:AbortSignal)=>Promise<void>}} [options]
 */
export async function runTextWhenFree(input, { needMs = 90_000, sleep = wait } = {}) {
  for (;;) {
    try {
      return await runText(input);
    } catch (err) {
      const busy = err instanceof AiError && err.kind === "BUDGET" && err.code === "ai_busy";
      if (!busy || input.signal?.aborted || input.deadlineAt - Date.now() < needMs + STEP_MS) throw err;
      await sleep(STEP_MS, input.signal);
    }
  }
}

function wait(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener?.("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });
}
