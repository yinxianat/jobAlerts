/**
 * Skill Mall card pictures (owner request 2026-12-16): one small hand-drawn SVG scene per motif, in the card's
 * color tone (globals.css `.card-art`), with gentle motion that stops under reduced motion. Fixed drawings only:
 * nothing here comes from the AI or the user. The picture is decorative; the card's title says what it is.
 */
const F = "var(--art-fg)";
const S = "var(--art-2)";

const MOTIFS = {
  // Going beyond, initiative: steps up to a star.
  stairs: (
    <>
      <path d="M18 54h14v-9h14v-9h14v-9h14v27z" fill={S} />
      <path d="M18 54h14v-9h14v-9h14v-9h14" fill="none" stroke={F} strokeWidth="2.5" strokeLinejoin="round" />
      <path className="a-pulse" d="m75 10 2.4 5 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4-3.9-3.8 5.4-.8z" fill={F} />
    </>
  ),
  // Ownership, leadership: a flag on a hill.
  flag: (
    <>
      <path d="M8 58c14-12 30-16 48-12s26 8 32 12z" fill={S} />
      <path d="M44 48V12" stroke={F} strokeWidth="2.5" strokeLinecap="round" />
      <path className="a-sway" d="M44 13c8-4 14 4 24 0v15c-10 4-16-4-24 0z" fill={F} />
    </>
  ),
  // Influence, conflict, feedback, disagree and commit: two speech bubbles.
  bubbles: (
    <>
      <g className="a-bob">
        <rect x="10" y="12" width="40" height="24" rx="10" fill={F} />
        <path d="m20 36-4 8 10-8z" fill={F} />
        <path d="M20 24h20" stroke="var(--art-bg)" strokeWidth="2.5" strokeLinecap="round" />
      </g>
      <g className="a-bob a-bob-2">
        <rect x="46" y="28" width="40" height="22" rx="10" fill={S} />
        <path d="m76 50 4 7-10-7z" fill={S} />
        <path d="M56 39h20" stroke={F} strokeWidth="2.5" strokeLinecap="round" />
      </g>
    </>
  ),
  // Failure and learning, mentoring: a sprout growing.
  sprout: (
    <>
      <path d="M26 54h44l-5 8H31z" fill={S} />
      <path d="M48 54V30" stroke={F} strokeWidth="2.5" strokeLinecap="round" />
      <g className="a-sway">
        <path d="M48 36c-12 0-18-8-18-16 10 0 18 6 18 16z" fill={F} />
        <path d="M48 30c0-10 8-16 18-16 0 8-6 16-18 16z" fill={F} opacity="0.75" />
      </g>
    </>
  ),
  // Ambiguity: a compass.
  compass: (
    <>
      <circle cx="48" cy="32" r="22" fill={S} />
      <circle cx="48" cy="32" r="22" fill="none" stroke={F} strokeWidth="2.5" />
      <g className="a-spin">
        <path d="m48 14 6 18-6 18-6-18z" fill={F} />
        <circle cx="48" cy="32" r="3" fill="var(--art-bg)" />
      </g>
    </>
  ),
  // Prioritization: a stack of cards, the top one lifting.
  stack: (
    <>
      <rect x="24" y="42" width="48" height="10" rx="3" fill={S} />
      <rect x="24" y="30" width="48" height="10" rx="3" fill={S} />
      <rect className="a-bob" x="24" y="14" width="48" height="12" rx="3" fill={F} />
      <path d="m78 20 6-5v10z" fill={F} />
    </>
  ),
  // Deadline pressure: a clock.
  clock: (
    <>
      <circle cx="48" cy="33" r="22" fill={S} />
      <circle cx="48" cy="33" r="22" fill="none" stroke={F} strokeWidth="2.5" />
      <path d="M48 33V19" stroke={F} strokeWidth="2.5" strokeLinecap="round" />
      <path className="a-spin" d="M48 33h14" stroke={F} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="48" cy="33" r="2.5" fill={F} />
    </>
  ),
  // Teamwork: two puzzle pieces meeting.
  puzzle: (
    <>
      <path d="M20 18h18c0-6 10-6 10 0h0v14c6 0 6 10 0 10v12H20z" fill={F} />
      <path className="a-bob" d="M52 18h22v36H52V42c6 0 6-10 0-10z" fill={S} />
    </>
  ),
  // Customer focus: a heart.
  heart: (
    <path className="a-pulse" d="M48 54S22 40 22 24c0-8 6-12 12-12 6 0 10 4 14 9 4-5 8-9 14-9 6 0 12 4 12 12 0 16-26 30-26 30z" fill={F} />
  ),
  // Impact and numbers: bars rising.
  chart: (
    <>
      <path d="M16 56h64" stroke={F} strokeWidth="2.5" strokeLinecap="round" />
      <rect x="22" y="40" width="10" height="14" rx="2" fill={S} />
      <rect x="38" y="30" width="10" height="24" rx="2" fill={S} />
      <rect className="a-bob" x="54" y="16" width="10" height="38" rx="2" fill={F} />
      <path d="m20 30 16-8 14 6 22-16" fill="none" stroke={F} strokeWidth="2" strokeDasharray="3 3" />
    </>
  ),
  // Technical deep dive, automation: two gears.
  gear: (
    <>
      <g className="a-spin">
        <circle cx="38" cy="32" r="14" fill="none" stroke={F} strokeWidth="7" strokeDasharray="5.5 3.5" />
        <circle cx="38" cy="32" r="9" fill={F} />
        <circle cx="38" cy="32" r="3.5" fill="var(--art-bg)" />
      </g>
      <circle cx="64" cy="42" r="9" fill="none" stroke={S} strokeWidth="5" strokeDasharray="4 3" />
      <circle cx="64" cy="42" r="5" fill={S} />
    </>
  ),
  // System design, scaling, migration: boxes connected.
  boxes: (
    <>
      <path d="M30 22h36M30 22v24M66 22v24" stroke={S} strokeWidth="2.5" />
      <rect x="20" y="12" width="20" height="16" rx="3" fill={F} />
      <rect x="56" y="12" width="20" height="16" rx="3" fill={S} />
      <rect className="a-pulse" x="20" y="40" width="20" height="16" rx="3" fill={S} />
      <rect className="a-pulse" x="56" y="40" width="20" height="16" rx="3" fill={F} />
    </>
  ),
  // Debugging: a bug under a magnifying glass.
  bug: (
    <>
      <g className="a-bob">
        <ellipse cx="42" cy="34" rx="10" ry="13" fill={F} />
        <circle cx="42" cy="19" r="6" fill={F} />
        <path d="M32 28h-7M32 36h-7M32 44h-6M52 28h7M52 36h7M52 44h6" stroke={F} strokeWidth="2.2" strokeLinecap="round" />
        <path d="M42 24v23" stroke="var(--art-bg)" strokeWidth="1.8" />
      </g>
      <circle className="a-blink" cx="66" cy="38" r="10" fill="none" stroke={S} strokeWidth="3.5" />
      <path d="m73 45 8 8" stroke={S} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  // Performance: a lightning bolt.
  bolt: (
    <>
      <circle cx="48" cy="32" r="24" fill={S} />
      <path className="a-pulse" d="M52 8 32 36h13l-4 20 21-29H48z" fill={F} />
    </>
  ),
  // Reliability, security: a shield with a check.
  shield: (
    <>
      <path d="M48 58s20-9 20-26V16l-20-8-20 8v16c0 17 20 26 20 26z" fill={F} />
      <path className="a-blink" d="m39 32 7 7 12-13" fill="none" stroke="var(--art-bg)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  // Data quality: drops into a clean table.
  drops: (
    <>
      <path className="a-bob" d="M36 10c4 6 7 10 7 14a7 7 0 0 1-14 0c0-4 3-8 7-14z" fill={F} />
      <path className="a-bob a-bob-2" d="M56 14c3 5 6 8 6 11a6 6 0 0 1-12 0c0-3 3-6 6-11z" fill={S} />
      <rect x="22" y="38" width="52" height="18" rx="3" fill={S} />
      <path d="M22 47h52M39 38v18M57 38v18" stroke={F} strokeWidth="2" />
    </>
  ),
  // Code quality: brackets around a tidy line.
  brackets: (
    <>
      <path d="M32 16 18 32l14 16M64 16l14 16-14 16" fill="none" stroke={F} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path className="a-pulse" d="M38 26h20M38 32h14M38 38h18" stroke={S} strokeWidth="3.5" strokeLinecap="round" />
    </>
  ),
};

/**
 * @param {{art:string, tone:number, className?:string, size?:"sm"|"lg"}} props
 */
export default function CardArt({ art, tone, className = "" }) {
  return (
    <div className={`card-art flex items-center justify-center overflow-hidden ${className}`} data-tone={tone} aria-hidden="true">
      <svg viewBox="0 0 96 64" className="h-full w-full" focusable="false">
        {MOTIFS[art] ?? MOTIFS.stairs}
      </svg>
    </div>
  );
}

/** Motif keys, for the catalog test. */
export const CARD_ART_KEYS = Object.freeze(Object.keys(MOTIFS));
