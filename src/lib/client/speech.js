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
 * One listening session. States: "starting" → "listening" → "done" (transcript ready to review), or
 * "denied" | "nospeech" | "nodevice" | "error". The transcript so far is always kept.
 * @param {{Ctor:Function, lang?:string, onChange:(s:{status:string, text:string, interim:string}) => void, noSpeechMs?:number, initialText?:string, setTimer?:typeof setTimeout, clearTimer?:typeof clearTimeout}} options
 * @returns {{start:() => void, stop:() => void, abort:() => void, state:() => {status:string, text:string, interim:string}}}
 */
export function createVoiceSession({ Ctor, lang = "en-US", onChange, noSpeechMs = NO_SPEECH_MS, initialText = "", setTimer = setTimeout, clearTimer = clearTimeout }) {
  const state = { status: "idle", text: initialText, interim: "" };
  let heard = false;
  let failed = null;
  let timer = null;
  let rec = null;
  const emit = () => onChange?.({ ...state });
  const set = (patch) => {
    Object.assign(state, patch);
    emit();
  };
  const disarm = () => {
    if (timer) clearTimer(timer);
    timer = null;
  };

  function start() {
    heard = false;
    failed = null;
    let ended = false;
    rec = new Ctor();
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
      const text = join(state.text, state.interim);
      set({ status: failed ?? "done", text, interim: "" });
    };
    set({ status: "starting", interim: "" });
    timer = setTimer(() => {
      timer = null;
      if (!heard) {
        failed = "nospeech";
        try {
          rec.abort();
        } catch {
          set({ status: "nospeech" });
        }
      }
    }, noSpeechMs);
    try {
      rec.start();
    } catch {
      disarm();
      set({ status: "error" });
    }
  }

  return {
    start,
    stop() {
      try {
        rec?.stop();
      } catch {
        set({ status: "done", text: join(state.text, state.interim), interim: "" });
      }
    },
    abort() {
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
