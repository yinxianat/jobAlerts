"use client";
/**
 * VoiceInput (TEAM-BRIEF SB2-1, UX-SPEC §11.6): a mic button, a live interim transcript, Stop, then an
 * editable transcript the user adds to the target field with [Add to text]. It never saves anything.
 * Each voice state has copy and a recovery action. Unsupported browsers see the copy, not a button.
 */
import { useEffect, useId, useRef, useState } from "react";
import { VOICE_COPY, createVoiceSession, getSpeechRecognition, micPermission, speechLang } from "#lib/client/speech.js";
import Button from "@/components/ui/Button.js";

/** @param {{size?:number}} props a microphone icon (the shared icon set has none) */
export function MicIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
      <path d="M12 18v4" />
    </svg>
  );
}

const ERROR_STATES = new Set(["denied", "nospeech", "nodevice", "error"]);

/**
 * @param {{onAppend:(text:string) => void, onTypeInstead?:() => void, label?:string, showPrivacy?:boolean, disabled?:boolean, lang?:string, addLabel?:string}} props
 *   `label` names what the voice is for ("Speak your story"); `showPrivacy` shows the privacy line
 *   (one instance per page); `lang` is the language to listen for (BCP-47, default the browser's);
 *   `addLabel` names the add button ("Check it")
 */
export default function VoiceInput({ onAppend, onTypeInstead, label = "Speak", showPrivacy = false, disabled = false, lang, addLabel = "Add to text" }) {
  const [supported, setSupported] = useState(null);
  const [voice, setVoice] = useState({ status: "idle", text: "", interim: "" });
  const [permission, setPermission] = useState("unknown");
  const session = useRef(null);
  const reviewId = useId();
  const reviewRef = useRef(null);

  useEffect(() => {
    queueMicrotask(() => setSupported(Boolean(getSpeechRecognition())));
    return () => session.current?.abort();
  }, []);

  useEffect(() => {
    if (voice.status === "done") reviewRef.current?.focus();
  }, [voice.status]);

  // Start inside the tap, with no await before it: Safari only listens when start() runs as part of the
  // user's gesture. The old session is let go first; it never updates this component again, and the new
  // one waits for its recognition to finish ending (owner bug report 2026-12-15: cancel, then Speak → silent).
  function start(keepText = false) {
    const Ctor = getSpeechRecognition();
    if (!Ctor) return setSupported(false);
    session.current?.abort();
    const next = createVoiceSession({ Ctor, lang: lang || speechLang(), onChange: setVoice, initialText: keepText ? voice.text : "" });
    session.current = next;
    next.start();
    micPermission().then((p) => {
      if (session.current === next) setPermission(p);
    });
  }
  const reset = () => {
    session.current?.abort();
    session.current = null;
    setVoice({ status: "idle", text: "", interim: "" });
  };
  const typeInstead = () => {
    reset();
    onTypeInstead?.();
  };

  if (supported === null) return null;
  if (!supported) {
    return (
      <p className="text-[14px] text-muted" data-testid="voice-unsupported">
        {VOICE_COPY.unsupported}
      </p>
    );
  }

  const listening = voice.status === "starting" || voice.status === "listening";
  const s = voice.status;
  return (
    <div className="min-w-0" data-testid="voice-input" data-state={s}>
      {!listening && s !== "done" && !ERROR_STATES.has(s) ? (
        <Button variant="secondary" onClick={() => start(false)} disabled={disabled} aria-pressed={false}>
          <span className="inline-flex items-center gap-2">
            <MicIcon />
            {label}
          </span>
        </Button>
      ) : null}

      {listening ? (
        <div className="rounded-sm border border-accent/40 bg-accent-soft p-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={() => session.current?.stop()} aria-pressed={true}>
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-danger" aria-hidden="true" />
                Stop
              </span>
            </Button>
            <p className="text-[14px] font-semibold" role="status">
              {s === "starting" && permission !== "granted" ? VOICE_COPY.prompt : "Listening… speak now."}
            </p>
          </div>
          <p className="pre-line mt-2 min-h-[24px] text-[15px] break-anywhere" aria-live="polite" data-testid="voice-live">
            {voice.text}
            {voice.text && voice.interim ? " " : ""}
            <span className="text-muted">{voice.interim}</span>
          </p>
        </div>
      ) : null}

      {ERROR_STATES.has(s) ? (
        <div className={`rounded-sm border p-3 ${s === "nospeech" ? "border-warning/40 bg-warning-soft" : "border-danger/40 bg-danger-soft"}`} role="alert" data-testid="voice-error">
          <p className="text-[15px]">{VOICE_COPY[s]}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {s === "nospeech" || s === "nodevice" || s === "denied" ? <Button variant="secondary" onClick={() => start(true)}>Try again</Button> : null}
            {s === "error" ? <Button variant="secondary" onClick={() => start(true)}>Continue</Button> : null}
            {voice.text ? <Button variant="secondary" onClick={() => setVoice((v) => ({ ...v, status: "done" }))}>Review transcript</Button> : null}
            <Button variant="text" onClick={typeInstead}>Type instead</Button>
          </div>
        </div>
      ) : null}

      {s === "done" ? (
        <div className="rounded-sm border border-border bg-surface-2 p-3">
          <label htmlFor={reviewId} className="mb-1 block text-[14px] font-semibold">
            Your words (edit before adding)
          </label>
          <textarea
            id={reviewId}
            ref={reviewRef}
            value={voice.text}
            onChange={(e) => setVoice((v) => ({ ...v, text: e.target.value }))}
            rows={3}
            className="w-full min-h-[88px] rounded-sm border border-border bg-surface px-3 py-2 text-[16px] focus:border-accent focus:outline-none"
            placeholder="We didn't catch any words. Try again, or type."
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={!voice.text.trim()}
              onClick={() => {
                onAppend(voice.text.trim());
                reset();
              }}
            >
              {addLabel}
            </Button>
            <Button variant="secondary" onClick={() => start(true)}>
              Keep talking
            </Button>
            <Button variant="text" onClick={reset}>
              Discard
            </Button>
          </div>
        </div>
      ) : null}

      {showPrivacy ? <p className="mt-1.5 text-[13px] text-muted">{VOICE_COPY.privacy}</p> : null}
    </div>
  );
}
