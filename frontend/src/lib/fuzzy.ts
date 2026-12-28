/**
 * Tiny dependency-free fuzzy matcher (subsequence with position scoring).
 * Consecutive-character and word-start bonuses make "kw" rank "kpi_wall"
 * above "queue". Returns null when the needle is not a subsequence.
 */
export function fuzzyScore(needle: string, haystack: string): number | null {
  const n = needle.toLowerCase();
  const h = haystack.toLowerCase();
  if (!n) return 0;
  let score = 0;
  let hi = 0;
  let prevHit = -2;
  for (let ni = 0; ni < n.length; ni++) {
    const ch = n[ni];
    let found = -1;
    for (let j = hi; j < h.length; j++) {
      if (h[j] === ch) {
        found = j;
        break;
      }
    }
    if (found === -1) return null;
    score += 10;
    if (found === prevHit + 1) score += 15; // consecutive run
    if (found === 0 || h[found - 1] === "_" || h[found - 1] === " ") score += 10; // word start
    score -= Math.min(found - hi, 5); // prefer tight matches
    prevHit = found;
    hi = found + 1;
  }
  return score;
}
