function formatCents(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Non-JSON error body; leave as null.
  }
  return { ok: response.ok, status: response.status, body };
}

function updateCartCount(cart) {
  const el = document.getElementById("cart-count");
  if (el && cart) {
    el.textContent = cart.items.reduce((n, item) => n + item.quantity, 0);
  }
}

async function refreshCartCount() {
  const { body } = await fetchJson("/api/cart");
  if (body?.cart) updateCartCount(body.cart);
}

/* ---------- products page ---------- */

async function renderProductsPage() {
  await refreshCartCount();
  const { body } = await fetchJson("/api/products");
  const grid = document.getElementById("product-grid");
  grid.innerHTML = "";
  for (const product of body.products) {
    const card = document.createElement("div");
    card.className = "product-card";
    card.innerHTML = `
      <div class="product-emoji">${product.emoji}</div>
      <div class="product-name">${product.name}</div>
      <div class="product-price">${formatCents(product.price)}</div>
      <button class="btn" data-product="${product.id}">Add to cart</button>
    `;
    card.querySelector("button").addEventListener("click", async (event) => {
      const { body: result } = await fetchJson("/api/cart/add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId: event.target.dataset.product }),
      });
      if (result?.cart) updateCartCount(result.cart);
    });
    grid.appendChild(card);
  }
}

/* ---------- checkout page ---------- */

function renderCart(cart) {
  updateCartCount(cart);
  const lines = document.getElementById("cart-lines");
  lines.innerHTML = "";
  if (cart.items.length === 0) {
    lines.innerHTML = `<p>Your cart is empty. <a href="/">Keep shopping →</a></p>`;
  }
  for (const item of cart.items) {
    const line = document.createElement("div");
    line.className = "cart-line";
    line.innerHTML = `
      <span>${item.product.emoji} ${item.product.name}<span class="qty">× ${item.quantity}</span></span>
      <span>${formatCents(item.product.price * item.quantity)}</span>
    `;
    lines.appendChild(line);
  }
  document.getElementById("subtotal").textContent = formatCents(cart.subtotal);
  document.getElementById("discount").textContent = `−${formatCents(cart.discount)}`;
  document.getElementById("total").textContent = formatCents(cart.total);

  const status = document.getElementById("coupon-status");
  if (cart.coupons.length > 0 && !status.classList.contains("error")) {
    status.textContent = `Applied: ${cart.coupons.join(", ")}`;
  }
}

async function renderCheckoutPage() {
  const { body } = await fetchJson("/api/cart");
  renderCart(body.cart);

  document.getElementById("coupon-apply").addEventListener("click", async () => {
    const input = document.getElementById("coupon-input");
    const status = document.getElementById("coupon-status");
    const banner = document.getElementById("error-banner");
    banner.hidden = true;
    status.classList.remove("error");

    const { ok, status: httpStatus, body: result } = await fetchJson("/api/coupon", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: input.value.trim() }),
    });

    if (ok && result?.cart) {
      renderCart(result.cart);
      status.textContent = `Applied: ${result.cart.coupons.join(", ")}`;
      return;
    }

    if (httpStatus >= 500) {
      banner.textContent = `Something went wrong applying your coupon (HTTP ${httpStatus}). Please try again.`;
      banner.hidden = false;
      return;
    }

    status.textContent = result?.error ?? "Could not apply coupon.";
    status.classList.add("error");
  });
}
