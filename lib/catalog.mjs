// The full searchable product catalog.
//
// Generated deterministically from a fixed seed rather than checked in as a
// data file: the catalog must be byte-identical at every commit, otherwise
// latency measurements taken on different revisions aren't comparable.
// Do not change SEED, CATALOG_SIZE, or the word lists without regenerating
// every baseline number you care about.

const SEED = 20240517;
const CATALOG_SIZE = 20000;

/** Linear congruential generator — same sequence on every platform and runtime. */
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const MATERIALS = [
  "Canvas", "Steel", "Merino", "Bamboo", "Ceramic", "Linen", "Walnut",
  "Copper", "Cork", "Denim", "Leather", "Recycled", "Titanium", "Glass",
];

const QUALIFIERS = [
  "Classic", "Everyday", "Compact", "Insulated", "Lightweight", "Heritage",
  "Traveler", "Studio", "Weekend", "Trail", "Commuter", "Minimal",
  "Oversized", "Packable", "Ribbed",
];

const NOUNS = [
  "Mug", "Tee", "Cap", "Tote", "Bottle", "Notebook", "Hoodie", "Socks",
  "Backpack", "Lamp", "Coaster", "Apron", "Beanie", "Wallet", "Pouch",
  "Tumbler", "Blanket", "Planter", "Keyring", "Journal",
];

const COLORS = [
  "Slate", "Ochre", "Sage", "Charcoal", "Sand", "Rust", "Indigo",
  "Bone", "Moss", "Clay",
];

const CATEGORIES = [
  "drinkware", "apparel", "bags", "stationery", "home",
  "accessories", "outdoor", "kitchen",
];

function buildCatalog() {
  const random = makeRandom(SEED);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const products = [];

  for (let i = 0; i < CATALOG_SIZE; i += 1) {
    const name = `${pick(QUALIFIERS)} ${pick(MATERIALS)} ${pick(NOUNS)}`;
    products.push({
      id: `sku-${String(i).padStart(5, "0")}`,
      name,
      color: pick(COLORS),
      category: pick(CATEGORIES),
      price: 500 + Math.floor(random() * 9500),
      // Precomputed so result ordering never depends on request-time work.
      popularity: Math.round(random() * 1000) / 1000,
    });
  }

  return products;
}

export const CATALOG = buildCatalog();
export { CATEGORIES };
