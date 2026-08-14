# Acme Shop

A small storefront: product grid, cart, and checkout with coupon codes.

## Run it

```sh
npm run dev
```

The shop serves at http://localhost:4173. No build step, no runtime dependencies.

## Structure

- `server.mjs` — HTTP server: static assets + JSON API (`/api/products`, `/api/search`, `/api/cart`, `/api/cart/add`, `/api/coupon`)
- `lib/` — catalog generation, search, HTTP helpers
- `public/` — storefront pages (`index.html`, `checkout.html`)
- `bench/` — latency benchmarks

Valid coupon codes: `SAVE10`, `WELCOME5`.

## Search API

`GET /api/search`

| Param | Type | Notes |
| --- | --- | --- |
| `q` | string | Required. Tokens are ANDed; misspellings match within 2 edits. |
| `minPrice` | integer | Optional, inclusive, in cents. |
| `maxPrice` | integer | Optional, inclusive, in cents. |

Returns `{ query, results, facets }`. `results` is capped at 20 products,
ordered by popularity. `facets` holds category counts across the full
filtered match set.

The searchable catalog is 20,000 items generated deterministically from a
fixed seed in `lib/catalog.mjs` — it is identical at every commit, so latency
numbers are comparable across revisions.

## Benchmarks

```sh
node bench/search-bench.mjs            # report p50/p95/p99
node bench/search-bench.mjs --json --max-p95 5
```

Exit codes follow the `git bisect run` contract: `0` under threshold, `1` over
it, `125` when the revision can't be measured. To hunt a regression, copy the
script somewhere outside the repository first so it survives checkouts:

```sh
cp bench/search-bench.mjs /tmp/bench.mjs
git bisect start <bad> <good>
git bisect run node /tmp/bench.mjs --json --max-p95 5
```
