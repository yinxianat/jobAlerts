/**
 * A friendly, simple portrait for a fictional sample person (Skill Mall sample stories, 2026-12-16). Drawn from
 * the AI's `look` settings only: no image is fetched and no real face is used. Decorative: the name is next to it.
 */
const SKIN = ["#f6d7c3", "#eac0a0", "#d9a27e", "#b97d57", "#8d5a3b", "#5e3b26"];
const HAIR = ["#2b2118", "#5a3a22", "#a8692e", "#d8b25c", "#8a8a8a"];
const SHIRT = ["#3e6ae1", "#1f9d8b", "#e0703a", "#8a5cd1", "#d44d7a", "#4b5563"];

const pick = (list, n) => list[Math.min(list.length, Math.max(1, Number(n) || 1)) - 1];

/**
 * @param {{look?:{skin?:number, hair?:string, hairColor?:number, shirt?:number, extra?:string}, size?:number, className?:string}} props
 */
export default function Avatar({ look = {}, size = 64, className = "" }) {
  const skin = pick(SKIN, look.skin);
  const hair = pick(HAIR, look.hairColor);
  const shirt = pick(SHIRT, look.shirt);
  const style = look.hair ?? "short";
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false" className={`shrink-0 rounded-full bg-surface-2 ${className}`} data-testid="avatar">
      {style === "long" ? <path d="M16 30c0-12 7-19 16-19s16 7 16 19v18H16z" fill={hair} /> : null}
      <path d="M10 64c2-11 11-16 22-16s20 5 22 16z" fill={shirt} />
      <rect x="27" y="40" width="10" height="9" rx="3" fill={skin} />
      <ellipse cx="32" cy="30" rx="12" ry="13" fill={skin} />
      {style === "short" ? <path d="M20 28c0-9 5-14 12-14s12 5 12 14c-3-5-7-7-12-7s-9 2-12 7z" fill={hair} /> : null}
      {style === "long" ? <path d="M20 28c0-9 5-14 12-14s12 5 12 14c-4-4-8-6-12-6s-8 2-12 6z" fill={hair} /> : null}
      {style === "bun" ? (
        <>
          <circle cx="32" cy="12" r="6" fill={hair} />
          <path d="M20 28c0-9 5-14 12-14s12 5 12 14c-3-5-7-7-12-7s-9 2-12 7z" fill={hair} />
        </>
      ) : null}
      {style === "curly" ? (
        <g fill={hair}>
          {[22, 27, 32, 37, 42].map((x) => <circle key={x} cx={x} cy={x === 22 || x === 42 ? 22 : 18} r="5" />)}
        </g>
      ) : null}
      <circle cx="27.5" cy="31" r="1.4" fill="#2b2118" />
      <circle cx="36.5" cy="31" r="1.4" fill="#2b2118" />
      <path d="M28 36.5c2.5 2 5.5 2 8 0" stroke="#2b2118" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      {look.extra === "glasses" ? (
        <g stroke="#2b2118" strokeWidth="1.3" fill="none">
          <circle cx="27.5" cy="31" r="3.6" />
          <circle cx="36.5" cy="31" r="3.6" />
          <path d="M31.1 31h1.8" />
        </g>
      ) : null}
      {look.extra === "headset" ? (
        <g stroke="#374151" strokeWidth="2.2" fill="none" strokeLinecap="round">
          <path d="M19 30c0-9 6-15 13-15s13 6 13 15" />
          <path d="M45 33c0 4-3 6-7 6" strokeWidth="1.5" />
        </g>
      ) : null}
      {look.extra === "cap" ? <path d="M19 24c1-7 6-11 13-11s12 4 13 11zM43 23h8v3h-8z" fill={shirt} /> : null}
    </svg>
  );
}
