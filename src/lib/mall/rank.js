/**
 * Skill Mall sample stories: the user's ranking (owner request 2026-12-16). Liked items (rating 1) first, then the
 * rest, then "not for me" (rating -1); otherwise the saved order is kept. Pure; runs anywhere.
 * @template {{rating?:number}} T
 * @param {T[]} items
 * @returns {T[]}
 */
export function byRating(items) {
  const group = (x) => (x?.rating === 1 ? 0 : x?.rating === -1 ? 2 : 1);
  return (items ?? [])
    .map((x, i) => [x, i])
    .sort((a, b) => group(a[0]) - group(b[0]) || a[1] - b[1])
    .map(([x]) => x);
}
