// Story Bank v2 client/pure pieces (SB2-1, SB2-2, SB2-5, SB2-7): the voice controller's feature
// detection and permission/error states with a mocked SpeechRecognition, the deterministic claims
// extractor and claim removal, the draft highlighter, and the request validators.
import { describe, expect, it, vi } from "vitest";
import { NO_SPEECH_MS, PREVIOUS_END_WAIT_MS, VOICE_COPY, createVoiceSession, getSpeechRecognition, micPermission, speechLang, stateForError } from "#lib/client/speech.js";
import { extractNewClaims, mergeClaims, removeClaimFrom } from "#lib/stories/claims.js";
import { highlightSegments } from "#lib/stories/highlight.js";
import { FEEDBACK_CHIPS, unresolvedCount, validateAcceptRequest, validatePolishRequest } from "#lib/stories/polish-shared.js";

/** A fake SpeechRecognition the tests drive by hand. */
function fakeRecognition() {
  const instances = [];
  class FakeRecognition {
    constructor() {
      instances.push(this);
      this.started = false;
    }
    start() {
      this.started = true;
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.onerror?.({ error: "aborted" });
      this.onend?.();
    }
    say(parts, resultIndex = 0) {
      const results = parts.map(([t, isFinal]) => Object.assign([{ transcript: t }], { isFinal }));
      this.onresult?.({ resultIndex, results });
    }
  }
  return { FakeRecognition, instances };
}

function session(opts = {}) {
  const { FakeRecognition, instances } = fakeRecognition();
  const states = [];
  const timers = [];
  const s = createVoiceSession({
    Ctor: FakeRecognition, lang: "en-GB", onChange: (st) => states.push(st),
    setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length), clearTimer: (id) => (timers[id - 1].cleared = true), registry: { active: null }, ...opts,
  });
  return { s, states, timers, rec: () => instances.at(-1), last: () => states.at(-1) };
}

describe("voice: feature detection and settings (SB2-1)", () => {
  it("finds SpeechRecognition or the webkit prefix, else null (unsupported)", () => {
    function A() {}
    function B() {}
    expect(getSpeechRecognition({ SpeechRecognition: A, webkitSpeechRecognition: B })).toBe(A);
    expect(getSpeechRecognition({ webkitSpeechRecognition: B })).toBe(B);
    expect(getSpeechRecognition({})).toBeNull();
    expect(getSpeechRecognition(undefined)).toBeNull();
    expect(VOICE_COPY.unsupported).toBe("Voice isn't supported in this browser. Use Chrome, Edge or Safari, or type.");
  });
  it("uses navigator.language, falling back to en-US", () => {
    expect(speechLang({ language: "en-GB" })).toBe("en-GB");
    expect(speechLang({ language: "" })).toBe("en-US");
    expect(speechLang({ language: "<script>" })).toBe("en-US");
    expect(speechLang(undefined)).toBe("en-US");
  });
  it("reads the microphone permission where the browser can tell", async () => {
    expect(await micPermission({ permissions: { query: async () => ({ state: "denied" }) } })).toBe("denied");
    expect(await micPermission({ permissions: { query: async () => ({ state: "prompt" }) } })).toBe("prompt");
    expect(await micPermission({ permissions: { query: async () => { throw new TypeError("no microphone permission name"); } } })).toBe("unknown");
    expect(await micPermission({})).toBe("unknown");
  });
  it("maps recognition errors to states", () => {
    expect(stateForError("not-allowed")).toBe("denied");
    expect(stateForError("service-not-allowed")).toBe("denied");
    expect(stateForError("no-speech")).toBe("nospeech");
    expect(stateForError("audio-capture")).toBe("nodevice");
    expect(stateForError("network")).toBe("error");
    expect(stateForError("aborted")).toBeNull();
  });
});

describe("voice: a listening session with a mocked SpeechRecognition", () => {
  it("starting → listening → interim and final text → done; never saves anything", () => {
    const t = session();
    t.s.start();
    expect(t.rec()).toMatchObject({ lang: "en-GB", continuous: true, interimResults: true, started: true });
    expect(t.last().status).toBe("starting");
    t.rec().onstart();
    expect(t.last().status).toBe("listening");
    t.rec().say([["I fixed the", false]]);
    expect(t.last()).toMatchObject({ text: "", interim: "I fixed the" });
    t.rec().say([["I fixed the queue.", true]]);
    expect(t.last()).toMatchObject({ text: "I fixed the queue.", interim: "" });
    // The real API keeps earlier results in the list; resultIndex marks where the new ones start.
    t.rec().say([["I fixed the queue.", true], ["It took two days", false]], 1);
    t.s.stop();
    expect(t.last()).toEqual({ status: "done", text: "I fixed the queue. It took two days", interim: "" });
  });

  it("ignores a late result after the session ended (no duplicated words)", () => {
    const t = session();
    t.s.start();
    t.rec().say([["The import failed", false]]);
    t.s.stop();
    t.rec().say([["The import failed.", true]]);
    t.rec().onend();
    expect(t.last()).toEqual({ status: "done", text: "The import failed", interim: "" });
  });

  it("no speech for 8 s → nospeech", () => {
    const t = session();
    t.s.start();
    t.rec().onstart();
    expect(t.timers[0].ms).toBe(NO_SPEECH_MS);
    t.timers[0].fn();
    expect(t.last().status).toBe("nospeech");
    expect(VOICE_COPY.nospeech).toBe("We didn't hear anything. Check your microphone and try again.");
  });

  it("speech before 8 s cancels the no-speech timer", () => {
    const t = session();
    t.s.start();
    t.rec().say([["hello", true]]);
    expect(t.timers[0].cleared).toBe(true);
  });

  it("permission denied → denied, with the blocked copy", () => {
    const t = session();
    t.s.start();
    t.rec().onerror({ error: "not-allowed" });
    t.rec().onend();
    expect(t.last().status).toBe("denied");
    expect(VOICE_COPY.denied).toMatch(/Microphone access is blocked/);
  });

  it("a recognition error keeps the transcript so far; Continue appends to it", () => {
    const t = session();
    t.s.start();
    t.rec().say([["first part", true]]);
    t.rec().onerror({ error: "network" });
    t.rec().onend();
    expect(t.last()).toMatchObject({ status: "error", text: "first part" });
    const again = session({ initialText: "first part" });
    again.s.start();
    again.rec().say([["second part", true]]);
    again.s.stop();
    expect(again.last().text).toBe("first part second part");
  });

  it("a start() that throws (e.g. already started) shows the error state", () => {
    const { FakeRecognition } = fakeRecognition();
    FakeRecognition.prototype.start = () => {
      throw new Error("InvalidStateError");
    };
    const onChange = vi.fn();
    createVoiceSession({ Ctor: FakeRecognition, onChange, setTimer: () => 1, clearTimer: () => {} }).start();
    expect(onChange.mock.calls.at(-1)[0].status).toBe("error");
  });
});

describe("voice: cancel, then speak again (owner bug report 2026-12-15)", () => {
  /** Recognitions that, like real ones, end a moment after stop()/abort() (the test calls finish()). */
  function slowRecognition() {
    const instances = [];
    class SlowRecognition {
      constructor() {
        instances.push(this);
        this.started = false;
      }
      start() {
        this.started = true;
      }
      stop() {
        this.stopping = true;
      }
      abort() {
        this.stopping = true;
        this.onerror?.({ error: "aborted" });
      }
      finish() {
        this.onend?.();
      }
    }
    return { SlowRecognition, instances };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const noTimers = { setTimer: () => 1, clearTimer: () => {} };

  it("a cancelled session never updates the screen again, even when its recognition ends late", () => {
    const { SlowRecognition, instances } = slowRecognition();
    const registry = { active: null };
    const first = vi.fn();
    const a = createVoiceSession({ Ctor: SlowRecognition, onChange: first, registry, ...noTimers });
    a.start();
    instances[0].onstart();
    a.abort();
    const calls = first.mock.calls.length;
    instances[0].finish();
    expect(first.mock.calls.length).toBe(calls);
  });

  it("a new session waits for the old recognition to end, then listens", async () => {
    const { SlowRecognition, instances } = slowRecognition();
    const registry = { active: null };
    const a = createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...noTimers });
    a.start();
    instances[0].onstart();
    a.abort(); // cancel in the middle
    const states = [];
    const b = createVoiceSession({ Ctor: SlowRecognition, onChange: (s) => states.push(s), registry, ...noTimers });
    b.start();
    expect(states.at(-1).status).toBe("starting");
    expect(instances).toHaveLength(1); // not started on top of the old one
    instances[0].finish();
    await flush();
    expect(instances).toHaveLength(2);
    expect(instances[1].started).toBe(true);
    instances[1].onstart();
    expect(states.at(-1).status).toBe("listening");
    instances[1].onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "hello again" }], { isFinal: true })] });
    expect(states.at(-1).text).toBe("hello again");
  });

  it("starts anyway if the old recognition never reports its end", () => {
    const { SlowRecognition, instances } = slowRecognition();
    const registry = { active: null };
    const timers = [];
    const opts = { setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length), clearTimer: () => {} };
    const a = createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...opts });
    a.start();
    a.abort();
    const b = createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...opts });
    b.start();
    timers.find((t) => t.ms === PREVIOUS_END_WAIT_MS).fn();
    expect(instances).toHaveLength(2);
    expect(instances[1].started).toBe(true);
  });

  it("with nothing still running, starts right away inside the tap", () => {
    const { SlowRecognition, instances } = slowRecognition();
    const registry = { active: null };
    const a = createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...noTimers });
    a.start();
    a.stop();
    instances[0].finish();
    createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...noTimers }).start();
    expect(instances[1].started).toBe(true);
  });

  it("a cancel while waiting for the old recognition means the new one never starts", async () => {
    const { SlowRecognition, instances } = slowRecognition();
    const registry = { active: null };
    const a = createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...noTimers });
    a.start();
    a.abort();
    const b = createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...noTimers });
    b.start();
    b.abort();
    instances[0].finish();
    await flush();
    expect(instances).toHaveLength(1);
  });

  it("Stop while still waiting ends the session without starting a new recognition", async () => {
    const { SlowRecognition, instances } = slowRecognition();
    const registry = { active: null };
    const a = createVoiceSession({ Ctor: SlowRecognition, onChange: () => {}, registry, ...noTimers });
    a.start();
    a.abort();
    const states = [];
    const b = createVoiceSession({ Ctor: SlowRecognition, onChange: (s) => states.push(s), registry, ...noTimers });
    b.start();
    b.stop();
    expect(states.at(-1).status).toBe("done");
    instances[0].finish();
    await flush();
    expect(instances).toHaveLength(1);
  });

  it("the same session can be cancelled and started again, and the second run listens", async () => {
    const { SlowRecognition, instances } = slowRecognition();
    const registry = { active: null };
    const states = [];
    const a = createVoiceSession({ Ctor: SlowRecognition, onChange: (s) => states.push(s), registry, ...noTimers });
    a.start();
    instances[0].onstart();
    a.abort();
    a.start();
    instances[0].finish();
    await flush();
    expect(instances).toHaveLength(2);
    instances[1].onstart();
    expect(states.at(-1).status).toBe("listening");
    instances[1].onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "second try" }], { isFinal: true })] });
    expect(states.at(-1).text).toBe("second try");
  });
});

describe("claims extractor (plan §16.5 step 1)", () => {
  const corpus = ["Race condition in the payment queue at Acme Pay. Took 3 days. Used kafka.", "It was about 12 customers."];
  it("flags numbers, %, money, dates, proper nouns and tech that aren't in the user's words", () => {
    const draft = "At Acme Pay I spent 3 days on the Kafka consumer. I led 40 engineers, saved $2M and cut errors by 30% in March using Redis at Stripe. AWS costs fell.";
    expect(extractNewClaims(draft, corpus).map((c) => c.text)).toEqual(["40 engineers", "$2M", "30%", "March", "Redis", "Stripe", "AWS"]);
  });
  it("accepts number words for digits and the other way round; ignores sentence-start capitals", () => {
    expect(extractNewClaims("Twelve customers complained. Then I fixed it. However, it took three days.", ["12 customers", "3 days"])).toEqual([]);
  });
  it("feedback text in the corpus removes the warning", () => {
    expect(extractNewClaims("I cut costs by 30%.", ["note"]).map((c) => c.text)).toEqual(["30%"]);
    expect(extractNewClaims("I cut costs by 30%.", ["note", "we cut costs by 30%"])).toEqual([]);
  });
  it("synonyms count: postgres in the words supports PostgreSQL in the draft", () => {
    expect(extractNewClaims("I tuned PostgreSQL.", ["we used postgres"])).toEqual([]);
  });
  it("merges judge claims without duplicates and caps the list", () => {
    expect(mergeClaims([{ text: "30%", source: "rules" }], ["30%", "\"the whole company\"", ""], 12)).toEqual([{ text: "30%", source: "rules" }, { text: "the whole company", source: "judge" }]);
    expect(mergeClaims([], ["a", "b", "c"], 2)).toHaveLength(2);
  });
  it("removes a claim deterministically and tidies what's left", () => {
    expect(removeClaimFrom("I cut costs by 30%.", "30%")).toEqual({ value: "I cut costs.", removed: true });
    expect(removeClaimFrom("I led 40 engineers at Stripe, then shipped.", "at Stripe")).toEqual({ value: "I led 40 engineers, then shipped.", removed: true });
    expect(removeClaimFrom("Nothing here.", "30%")).toEqual({ value: "Nothing here.", removed: false });
    expect(removeClaimFrom("30%", "30%")).toEqual({ value: null, removed: true });
  });
});

describe("draft highlighting and request helpers", () => {
  it("splits text into change and claim segments; claims win overlaps", () => {
    const segs = highlightSegments("I led 40 engineers and fixed it.", { changes: [{ after: "I led 40 engineers" }, { after: "fixed it" }], claims: [{ text: "40 engineers" }] });
    expect(segs).toEqual([
      { text: "I led ", kind: "plain", ref: null },
      { text: "40 engineers", kind: "claim", ref: 0 },
      { text: " and ", kind: "plain", ref: null },
      { text: "fixed it", kind: "change", ref: 1 },
      { text: ".", kind: "plain", ref: null },
    ]);
    expect(highlightSegments("", {})).toEqual([]);
  });
  it("validates polish and accept requests", () => {
    expect(FEEDBACK_CHIPS.map((c) => c.key)).toEqual(["more_precise", "more_technical", "shorter", "emphasise_role", "add_result", "simpler_english", "more_formal"]);
    expect(validatePolishRequest({})).toEqual({ ok: true, feedback: { chips: [], text: null } });
    expect(validatePolishRequest({ feedback: { chips: ["shorter", "more_precise"], text: " a\u0007b " } })).toEqual({ ok: true, feedback: { chips: ["more_precise", "shorter"], text: "ab" } });
    expect(validatePolishRequest({ feedback: { text: "a\u0000" } }).ok).toBe(false);
    expect(validateAcceptRequest({ keep: ["x"], round: 2 })).toEqual({ ok: true, round: 2, keep: ["x"], remove: [] });
    expect(validateAcceptRequest({ round: 0 }).field).toBe("round");
    expect(validateAcceptRequest({ remove: "x" }).field).toBe("remove");
    expect(unresolvedCount([{ text: "a" }, { text: "b" }], { a: "keep" })).toBe(1);
  });
});
