/**
 * Browser voice-to-text for Story Bank v2 (TEAM-BRIEF SB2-1, plan §16.6, UX-SPEC §11.6) using the Web
 * Speech API (`SpeechRecognition` / `webkitSpeechRecognition`). No audio reaches CareerPlans: the
 * browser turns speech into text, and the user edits the transcript before it's added anywhere.
 * Framework-free, so it is unit tested with a fake recognition class.
 */

/** Copy for each voice state (UX-SPEC §11.6, worded for stories; SB2-1 for "unsupported"). */
export const VOICE_COPY = Object.freeze({
  unsupported: "Voice isn't supported in this browser. Use Chrome, Edge or Safari, or type.",
  prompt: "Allow microphone access to use voice.",
  denied: "Microphone access is blocked. Allow it in your browser's site settings, or type.",
  nospeech: "We didn't hear anything. Check your microphone and try again.",
  nodevice: "We couldn't find a microphone. Connect one and try again, or type.",
  error: "Voice recognition stopped. Your transcript so far is kept.",
  privacy: "Voice is turned into text by your browser. In Chrome, Google processes the audio. Nothing is recorded by CareerPlans.",
});

/** Seconds of silence after starting before "We didn't hear anything" (UX-SPEC §11.6). */
export const NO_SPEECH_MS = 8000;

/**
 * The browser's speech recognition class, or null when unsupported (e.g. Firefox).
 * @param {object} [win] defaults to `window`
 * @returns {Function|null}
 */
export function getSpeechRecognition(win = typeof window === "undefined" ? undefined : window) {
  if (!win) return null;
  const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
  return typeof Ctor === "function" ? Ctor : null;
}

/**
 * @param {{language?:string}} [nav] defaults to `navigator`
 * @returns {string} a BCP-47 tag: `navigator.language`, else "en-US"
 */
export function speechLang(nav = typeof navigator === "undefined" ? undefined : navigator) {
  const lang = typeof nav?.language === "string" ? nav.language.trim() : "";
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lang) ? lang : "en-US";
}

/**
 * The microphone permission, where the browser can tell (Permissions API).
 * @param {{permissions?:{query:Function}}} [nav]
 * @returns {Promise<"granted"|"denied"|"prompt"|"unknown">}
 */
export async function micPermission(nav = typeof navigator === "undefined" ? undefined : navigator) {
  try {
    const status = await nav?.permissions?.query?.({ name: "microphone" });
    return ["granted", "denied", "prompt"].includes(status?.state) ? status.state : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Map a SpeechRecognition error code to a voice state.
 * @param {string} code `SpeechRecognitionErrorEvent.error`
 * @returns {"denied"|"nospeech"|"nodevice"|"error"|null} null for our own abort
 */
export function stateForError(code) {
  if (code === "not-allowed" || code === "service-not-allowed") return "denied";
  if (code === "no-speech") return "nospeech";
  if (code === "audio-capture") return "nodevice";
  if (code === "aborted") return null;
  return "error";
}

function join(a, b) {
  const left = (a ?? "").trim();
  const right = (b ?? "").trim();
  return left && right ? `${left} ${right}` : left || right;
}

/**
 * The page's one recognition (browsers allow one at a time). A new session waits for the previous one to
 * finish shutting down before it starts its own; starting while the old one is still ending can fail
 * silently, which left the mic deaf after a cancel (owner bug report 2026-12-15).
 */
const pageVoice = { active: null };

/** How long a new session waits for the previous recognition to end before starting anyway. */
export const PREVIOUS_END_WAIT_MS = 1000;

/**
 * One listening session. States: "starting" → "listening" → "done" (transcript ready to review), or
 * "denied" | "nospeech" | "nodevice" | "error". The transcript so far is always kept.
 * `abort()` is the owner letting go of the session (reset, a new session, unmount): after it the
 * session never calls `onChange` again, so a late `onend` can't overwrite a newer session's state.
 * @param {{Ctor:Function, lang?:string, onChange:(s:{status:string, text:string, interim:string}) => void, noSpeechMs?:number, initialText?:string, setTimer?:typeof setTimeout, clearTimer?:typeof clearTimeout, registry?:{active:object|null}}} options
 *   `registry` tracks the page's active recognition (tests pass their own)
 * @returns {{start:() => void, stop:() => void, abort:() => void, state:() => {status:string, text:string, interim:string}}}
 */
export function createVoiceSession({ Ctor, lang = "en-US", onChange, noSpeechMs = NO_SPEECH_MS, initialText = "", setTimer = setTimeout, clearTimer = clearTimeout, registry = pageVoice }) {
  const state = { status: "idle", text: initialText, interim: "" };
  let heard = false;
  let failed = null;
  let timer = null;
  let rec = null;
  let detached = false;
  let run = 0;
  const emit = () => {
    if (!detached) onChange?.({ ...state });
  };
  const set = (patch) => {
    Object.assign(state, patch);
    emit();
  };
  const disarm = () => {
    if (timer) clearTimer(timer);
    timer = null;
  };

  function begin() {
    let ended = false;
    let release = () => {};
    const entry = { rec: null, done: new Promise((resolve) => (release = resolve)) };
    const finish = () => {
      if (registry.active === entry) registry.active = null;
      release();
    };
    rec = new Ctor();
    entry.rec = rec;
    registry.active = entry;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onstart = () => {
      if (!failed) set({ status: "listening" });
    };
    rec.onresult = (e) => {
      // A late result after the session ended was already folded in as interim text: ignore it.
      if (ended) return;
      heard = true;
      disarm();
      let interim = "";
      let finals = "";
      for (let i = e.resultIndex ?? 0; i < e.results.length; i += 1) {
        const r = e.results[i];
        const t = r?.[0]?.transcript ?? "";
        if (r.isFinal) finals = join(finals, t);
        else interim = join(interim, t);
      }
      set({ text: join(state.text, finals), interim });
    };
    rec.onerror = (e) => {
      const s = stateForError(e?.error);
      if (s) failed = s;
    };
    rec.onend = () => {
      if (ended) return;
      ended = true;
      disarm();
      finish();
      const text = join(state.text, state.interim);
      set({ status: failed ?? "done", text, interim: "" });
    };
    const mine = rec;
    timer = setTimer(() => {
      timer = null;
      if (!heard && rec === mine) {
        failed = "nospeech";
        try {
          mine.abort();
        } catch {
          finish();
          set({ status: "nospeech" });
        }
      }
    }, noSpeechMs);
    try {
      rec.start();
    } catch {
      disarm();
      finish();
      set({ status: "error" });
    }
  }

  function start() {
    // A reused session lets go of its previous recognition and timer first.
    disarm();
    rec = null;
    heard = false;
    failed = null;
    detached = false;
    run += 1;
    const myRun = run;
    set({ status: "starting", interim: "" });
    const prev = registry.active;
    if (!prev) return begin(); // the usual case: start inside the tap (Safari needs the user gesture)
    try {
      prev.rec?.abort();
    } catch {
      // already ended
    }
    let waited = null;
    let fired = false;
    const go = () => {
      if (fired) return; // the wait timer and the previous session's end both call this
      fired = true;
      if (waited) clearTimer(waited);
      waited = null;
      if (!detached && run === myRun) begin();
    };
    waited = setTimer(go, PREVIOUS_END_WAIT_MS);
    prev.done.then(go);
  }

  return {
    start,
    stop() {
      if (!rec) {
        // Still waiting for the previous recognition to end: nothing was heard yet.
        detached = false;
        run += 1;
        return set({ status: "done", text: join(state.text, state.interim), interim: "" });
      }
      try {
        rec.stop();
      } catch {
        set({ status: "done", text: join(state.text, state.interim), interim: "" });
      }
    },
    abort() {
      detached = true;
      run += 1;
      disarm();
      failed = failed ?? "done";
      try {
        rec?.abort();
      } catch {
        // already ended
      }
    },
    state: () => ({ ...state }),
  };
}

/**
 * Text to speech for "Listen" in English practice (browser speechSynthesis; no audio leaves the browser).
 * @param {object} [win] defaults to `window`
 * @returns {boolean}
 */
export function canSpeakAloud(win = typeof window === "undefined" ? undefined : window) {
  return Boolean(win?.speechSynthesis && typeof win.SpeechSynthesisUtterance === "function");
}

/**
 * Read text aloud, stopping anything already being read. Resolves when it ends, is stopped or fails.
 * @param {string} text
 * @param {{lang?:string, rate?:number, win?:object}} [options] `rate` 0.85 is a little slower than normal
 * @returns {{done:Promise<void>, stop:() => void}}
 */
export function speakAloud(text, { lang = "en-US", rate = 0.9, win = typeof window === "undefined" ? undefined : window } = {}) {
  if (!canSpeakAloud(win) || !String(text ?? "").trim()) return { done: Promise.resolve(), stop: () => {} };
  const synth = win.speechSynthesis;
  synth.cancel();
  const u = new win.SpeechSynthesisUtterance(String(text));
  u.lang = lang;
  u.rate = rate;
  const voice = synth.getVoices?.().find((v) => v.lang === lang) ?? synth.getVoices?.().find((v) => v.lang?.startsWith(lang.split("-")[0]));
  if (voice) u.voice = voice;
  const done = new Promise((resolve) => {
    u.onend = () => resolve();
    u.onerror = () => resolve();
  });
  synth.speak(u);
  return { done, stop: () => synth.cancel() };
}
