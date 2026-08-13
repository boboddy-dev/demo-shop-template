import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { searchProducts } from "./lib/search-index.mjs";

const PORT = process.env.PORT ?? 4173;
const PUBLIC_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "public");

// The six items on the home page. The full searchable catalog lives in
// lib/catalog.mjs and is only reachable through /api/search.
const PRODUCTS = [
  { id: "mug-classic", name: "Classic Mug", price: 1400, emoji: "☕" },
  { id: "tee-logo", name: "Logo Tee", price: 2500, emoji: "👕" },
  { id: "cap-canvas", name: "Canvas Cap", price: 1900, emoji: "🧢" },
  { id: "tote-daily", name: "Daily Tote", price: 2200, emoji: "👜" },
  { id: "bottle-steel", name: "Steel Bottle", price: 2800, emoji: "🥤" },
  { id: "notebook-dot", name: "Dot Notebook", price: 1200, emoji: "📓" },
];

const COUPONS = {
  SAVE10: { code: "SAVE10", pct: 10 },
  WELCOME5: { code: "WELCOME5", pct: 5 },
};

// Single in-memory cart — this is a demo storefront, no sessions.
const cart = {
  items: [],
  coupons: [],
};

function cartSubtotal() {
  return cart.items.reduce((sum, item) => {
    const product = PRODUCTS.find((p) => p.id === item.productId);
    return sum + product.price * item.quantity;
  }, 0);
}

function cartDiscount() {
  const subtotal = cartSubtotal();
  return cart.coupons.reduce(
    (sum, coupon) => sum + Math.round((subtotal * coupon.pct) / 100),
    0,
  );
}

function serializeCart() {
  const subtotal = cartSubtotal();
  const discount = cartDiscount();
  return {
    items: cart.items.map((item) => ({
      ...item,
      product: PRODUCTS.find((p) => p.id === item.productId),
    })),
    coupons: cart.coupons.map((c) => c.code),
    subtotal,
    discount,
    total: subtotal - discount,
  };
}

function applyCoupon(code) {
  const coupon = COUPONS[code?.toUpperCase()];
  if (!coupon) {
    return { status: 400, body: { error: "Invalid coupon code" } };
  }

  const existing = cart.coupons.find((c) => c.code === coupon.code);
  if (existing) {
    // Re-applying just refreshes the applied timestamp.
    existing.appliedAt.push(Date.now());
    return { status: 200, body: { cart: serializeCart() } };
  }

  cart.coupons.push({ ...coupon, appliedAt: Date.now() });
  return { status: 200, body: { cart: serializeCart() } };
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

async function serveStatic(res, urlPath) {
  const file = urlPath === "/" ? "/index.html" : urlPath;
  try {
    const content = await readFile(join(PUBLIC_DIR, file));
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(content);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/api/products") {
      return sendJson(res, 200, { products: PRODUCTS });
    }
    if (req.method === "GET" && url.pathname === "/api/search") {
      const query = url.searchParams.get("q") ?? "";
      const { results, facets } = searchProducts(query);
      return sendJson(res, 200, { query, results, facets });
    }
    if (req.method === "GET" && url.pathname === "/api/cart") {
      return sendJson(res, 200, { cart: serializeCart() });
    }
    if (req.method === "POST" && url.pathname === "/api/cart/add") {
      const { productId } = await readJsonBody(req);
      if (!PRODUCTS.some((p) => p.id === productId)) {
        return sendJson(res, 400, { error: "Unknown product" });
      }
      const line = cart.items.find((item) => item.productId === productId);
      if (line) {
        line.quantity += 1;
      } else {
        cart.items.push({ productId, quantity: 1 });
      }
      return sendJson(res, 200, { cart: serializeCart() });
    }
    if (req.method === "POST" && url.pathname === "/api/coupon") {
      const { code } = await readJsonBody(req);
      const result = applyCoupon(code);
      return sendJson(res, result.status, result.body);
    }
    if (req.method === "GET") {
      return serveStatic(res, url.pathname);
    }
    sendJson(res, 405, { error: "Method not allowed" });
  } catch (error) {
    console.error(`[acme-shop] ${req.method} ${url.pathname} failed:`, error);
    sendJson(res, 500, { error: "Internal Server Error" });
  }
});

server.listen(PORT, () => {
  console.log(`acme-shop listening on http://localhost:${PORT}`);
});
