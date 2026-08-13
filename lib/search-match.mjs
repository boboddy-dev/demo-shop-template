// Match resolution for search: given the query tokens, decide which catalog
// positions are hits. Ranking, faceting, and paging live in search-index.mjs.

/**
 * Catalog positions matching every token, via postings-list intersection.
 * Returns an empty array when any token has no postings.
 */
export function matchPositions(postings, tokens) {
  if (tokens.length === 0) return [];

  // Intersect smallest-first so the working set shrinks immediately.
  const buckets = tokens.map((token) => postings.get(token) ?? []);
  if (buckets.some((bucket) => bucket.length === 0)) return [];
  buckets.sort((a, b) => a.length - b.length);

  let matches = buckets[0];
  for (let i = 1; i < buckets.length; i += 1) {
    const next = new Set(buckets[i]);
    matches = matches.filter((position) => next.has(position));
    if (matches.length === 0) return [];
  }
  return matches;
}
