// Inverted index over the catalog.
//
// The index is built once at module load. A request only touches the postings
// for the tokens it actually asked for, so search cost scales with the number
// of matches rather than the size of the catalog.

import { CATALOG } from "./catalog.mjs";

/** Lowercase, strip punctuation, drop one-character noise tokens. */
export function tokenize(text) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1);
}

function buildIndex() {
  const postings = new Map();
  CATALOG.forEach((product, position) => {
    const tokens = tokenize(`${product.name} ${product.color} ${product.category}`);
    for (const token of tokens) {
      let bucket = postings.get(token);
      if (!bucket) {
        bucket = [];
        postings.set(token, bucket);
      }
      // Tokens repeat within a single product name; only index it once.
      if (bucket[bucket.length - 1] !== position) bucket.push(position);
    }
  });
  return postings;
}

const POSTINGS = buildIndex();

/**
 * Products matching every token in `query`, most popular first.
 * Returns at most `limit` products.
 */
export function searchProducts(query, limit = 20) {
  const tokens = tokenize(query ?? "");
  if (tokens.length === 0) return [];

  // Intersect postings smallest-first so the working set shrinks immediately.
  const buckets = tokens.map((token) => POSTINGS.get(token) ?? []);
  if (buckets.some((bucket) => bucket.length === 0)) return [];
  buckets.sort((a, b) => a.length - b.length);

  let matches = buckets[0];
  for (let i = 1; i < buckets.length; i += 1) {
    const next = new Set(buckets[i]);
    matches = matches.filter((position) => next.has(position));
    if (matches.length === 0) return [];
  }

  return matches
    .map((position) => CATALOG[position])
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, limit);
}
