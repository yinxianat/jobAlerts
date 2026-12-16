/**
 * An anime-style portrait for a fictional sample person (Skill Mall sample stories; owner asked for anime avatars
 * 2026-12-16). Original drawing, not any existing character. Drawn from the AI's `look` settings only: no image is
 * fetched and no real face is used. Decorative: the person's name is always next to it.
 */
const SKIN = ["#fde7d9", "#f6d3bd", "#e8b48f", "#c98b62", "#9a6142", "#6b412b"];
const HAIR = ["#2a2540", "#6b4226", "#c0563b", "#e8c56a", "#aab4c8"];
const HAIR_SHADE = ["#16122a", "#4a2c18", "#8f3a26", "#c9a14a", "#7f8aa1"];
const SHIRT = ["#3e6ae1", "#1f9d8b", "#e0703a", "#8a5cd1", "#d44d7a", "#4b5563"];
const EYES = ["#3b6fd8", "#7a4a2a", "#2f9e6e", "#8b5cd6", "#c2410c"];
const INK = "#1f1a2e";

const pick = (list, n) => list[Math.min(list.length, Math.max(1, Number(n) || 1)) - 1];

/** Spiky anime bangs across the forehead. */
const BANGS = "M30 44 C28 24 38 13 50 13 C62 13 72 24 70 44 L66 33 L62 40 L58 29 L54 38 L50 27 L46 38 L42 29 L38 40 L34 33 Z";

function Eye({ cx, iris }) {
  return (
    <g>
      <ellipse cx={cx} cy="48" rx="5" ry="6.4" fill="#fff" />
      <ellipse cx={cx} cy="48.6" rx="4.3" ry="5.8" fill={iris} />
      <ellipse cx={cx} cy="49.4" rx="2.4" ry="3.4" fill={INK} />
      <circle cx={cx - 1.6} cy="45.6" r="1.7" fill="#fff" />
      <circle cx={cx + 1.7} cy="51.4" r="0.8" fill="#fff" />
      <path d={`M${cx - 6} 43.6 Q${cx} 39.6 ${cx + 6} 43`} stroke={INK} strokeWidth="2.2" fill="none" strokeLinecap="round" />
    </g>
  );
}

/**
 * @param {{look?:{skin?:number, hair?:string, hairColor?:number, shirt?:number, extra?:string}, size?:number, className?:string}} props
 */
export default function Avatar({ look = {}, size = 64, className = "" }) {
  const skin = pick(SKIN, look.skin);
  const hair = pick(HAIR, look.hairColor);
  const shade = pick(HAIR_SHADE, look.hairColor);
  const shirt = pick(SHIRT, look.shirt);
  const iris = EYES[((Number(look.hairColor) || 1) + (Number(look.shirt) || 1)) % EYES.length];
  const style = look.hair ?? "short";
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true" focusable="false" className={`shrink-0 rounded-full bg-surface-2 ${className}`} data-testid="avatar">
      {/* Hair behind the face */}
      {style === "long" ? <path d="M28 40 C26 22 38 11 50 11 C62 11 74 22 72 40 L75 82 L64 75 L66 52 L34 52 L36 75 L25 82 Z" fill={shade} /> : null}
      {style === "bun" ? (
        <>
          <circle cx="50" cy="10" r="8.5" fill={hair} />
          <rect x="45" y="15" width="10" height="3" rx="1.5" fill={shirt} />
        </>
      ) : null}
      {style === "curly" ? (
        <g fill={shade}>
          {[[30, 30], [28, 42], [31, 53], [70, 30], [72, 42], [69, 53], [38, 17], [50, 12], [62, 17]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="8" />
          ))}
        </g>
      ) : null}

      {/* Shoulders, neck, face */}
      <path d="M16 100 C19 84 33 77 50 77 C67 77 81 84 84 100 Z" fill={shirt} />
      <path d="M43 77 L50 87 L57 77" stroke="#fff" strokeOpacity="0.85" strokeWidth="2.4" fill="none" strokeLinejoin="round" />
      <rect x="45" y="62" width="10" height="16" rx="3" fill={skin} />
      <ellipse cx="32" cy="47" rx="3" ry="5" fill={skin} />
      <ellipse cx="68" cy="47" rx="3" ry="5" fill={skin} />
      <path d="M32 42 C32 28 40 20 50 20 C60 20 68 28 68 42 C68 54 60 64 50 69 C40 64 32 54 32 42 Z" fill={skin} />

      {/* Eyes, blush, nose, mouth */}
      <Eye cx={41} iris={iris} />
      <Eye cx={59} iris={iris} />
      <ellipse cx="36" cy="56" rx="4" ry="2" fill="#ff8fa3" opacity="0.45" />
      <ellipse cx="64" cy="56" rx="4" ry="2" fill="#ff8fa3" opacity="0.45" />
      <path d="M50.5 53 l-1 2.6" stroke={INK} strokeOpacity="0.35" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M46.5 60 Q50 63 53.5 60" stroke={INK} strokeWidth="1.6" fill="none" strokeLinecap="round" />

      {/* Hair in front */}
      {style === "bald" ? (
        <path d="M32 38 C32 24 40 17 50 17 C60 17 68 24 68 38 C62 30 56 28 50 28 C44 28 38 30 32 38 Z" fill={hair} />
      ) : (
        <>
          <path d={BANGS} fill={hair} />
          {style === "short" ? <path d="M34 22 L29 10 L40 16 L44 6 L50 14 L57 5 L60 16 L71 10 L66 22 Z" fill={hair} /> : null}
          {style === "long" ? (
            <g fill={hair}>
              <path d="M31 40 C29 52 30 62 33 70 L37 66 C35 58 35 50 36 42 Z" />
              <path d="M69 40 C71 52 70 62 67 70 L63 66 C65 58 65 50 64 42 Z" />
            </g>
          ) : null}
          {style === "curly" ? (
            <g fill={hair}>
              {[36, 43, 50, 57, 64].map((x) => (
                <circle key={x} cx={x} cy={x === 50 ? 22 : 24} r="6" />
              ))}
            </g>
          ) : null}
          <path d="M39 21 Q46 17.5 54 19.5" stroke="#fff" strokeOpacity="0.45" strokeWidth="2.2" fill="none" strokeLinecap="round" />
        </>
      )}

      {/* Extras */}
      {look.extra === "glasses" ? (
        <g stroke={INK} strokeWidth="1.5" fill="#fff" fillOpacity="0.12">
          <circle cx="41" cy="48" r="7.6" />
          <circle cx="59" cy="48" r="7.6" />
          <path d="M48.6 47.5 h2.8" fill="none" />
        </g>
      ) : null}
      {look.extra === "headset" ? (
        <g>
          <path d="M28 46 C27 18 73 18 72 46" stroke="#374151" strokeWidth="3.4" fill="none" strokeLinecap="round" />
          <rect x="24" y="40" width="7" height="13" rx="3" fill="#374151" />
          <rect x="69" y="40" width="7" height="13" rx="3" fill="#374151" />
          <path d="M71 52 C70 60 64 62 57 61" stroke="#374151" strokeWidth="1.8" fill="none" strokeLinecap="round" />
          <circle cx="56" cy="61" r="1.8" fill="#374151" />
        </g>
      ) : null}
      {look.extra === "cap" ? (
        <g fill={shirt}>
          <path d="M29 31 C30 15 70 15 71 31 Z" />
          <path d="M62 28 L86 30 L84 35 L63 33 Z" />
        </g>
      ) : null}
    </svg>
  );
}
