# Acme Shop

A small storefront: product grid, cart, and checkout with coupon codes.

## Run it

```sh
npm run dev
```

The shop serves at http://localhost:4173. No build step, no runtime dependencies.

## Structure

- `server.mjs` — HTTP server: static assets + JSON API (`/api/products`, `/api/cart`, `/api/cart/add`, `/api/coupon`)
- `public/` — storefront pages (`index.html`, `checkout.html`)

Valid coupon codes: `SAVE10`, `WELCOME5`.
