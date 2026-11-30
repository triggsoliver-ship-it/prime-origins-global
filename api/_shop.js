/**
 * CBD drop-ship shop: suppliers, the legal filter, pricing and the live catalogue.
 * Shared by /api/shop-catalogue and /api/shop-checkout (files starting with "_" are not routes).
 * Paid orders: Stripe sends them to https://primeorigins.org/api/shop/stripe-webhook, which emails the order
 * (address, items, cost, margin) and, once SUPPLIER_EMAIL_<ID> is set there, the drop-ship order to the supplier.
 *
 * How the money works: we sell at the supplier's own price plus our markup. When a customer pays, the order
 * (with their delivery address) goes to the supplier, who posts it to the customer. We keep the difference.
 * When a supplier gives us trade prices, set costBasis to "trade" and tradeDiscount, and lower the markup.
 */

const SUPPLIERS = [
  {
    id: "originals",
    name: "Originals CBD",
    domain: "originalscbd.co.uk",
    enabled: true,
    costBasis: "retail", // "retail" = we pay their shop price; "trade" = shop price minus tradeDiscount
    tradeDiscount: 0,
    markup: 0.25, // our price = their price × 1.25, rounded up to .99
  },
  {
    id: "hemphash",
    name: "HempHash",
    domain: "hemphash.co.uk",
    enabled: true,
    costBasis: "retail",
    tradeDiscount: 0,
    markup: 0.25,
  },
  {
    // budworks.co.uk could not be reached when this was built. Turn on once the address is confirmed.
    id: "budworks",
    name: "Budworks",
    domain: "budworks.co.uk",
    enabled: false,
    costBasis: "retail",
    tradeDiscount: 0,
    markup: 0.25,
  },
];

/** Delivery we charge the customer, per order. */
const DELIVERY = { pence: 399, freeOverPence: 6000, label: "Tracked UK delivery" };

/* ------------------------------------------------------------------ */
/* Legal filter                                                         */
/* ------------------------------------------------------------------ */
/*
 * UK rules this enforces (not optional):
 *  - CBD flower, buds, hash/resin, pollen and other plant material are controlled cannabis under the Misuse of
 *    Drugs Act whatever the THC level (Home Office drug licensing factsheet). Never listed.
 *  - Concentrates made for vaping or dabbing (crumble, shatter, wax, live resin, rosin, distillate, isolate) are left out:
 *    they can't meet the 1mg "exempt product" test because they're designed to be consumed.
 *  - Vape cartridges, pods and disposables are left out unless their lab certificate shows no THC (add their
 *    product handles to COA_CLEARED). Plain CBD e-liquids marked zero THC are listed.
 *  - CBD food (oils, drops, capsules, gummies, edibles) is only listed if the brand's products are on the FSA public
 *    list for England and Wales (FSA_LISTED_BRANDS). Check https://data.food.gov.uk/cbd-products/products-list
 *  - Pet products are left out (veterinary rules).
 */
const BANNED = /\b(flowers?|buds?|smalls|pre-?rolls?|joints?|blunts?|hash|resin|pollen|charas|kief|moon ?rocks?|rocks?|trim|biomass|hemp tea|herbal tea|cbd tea|crumble|shatter|wax|rosin|live resin|distillate|isolate|dabs?|concentrates?|grinders?|rolling|papers|prep kit)\b/i;
const PET = /\b(dogs?|cats?|pets?|horses?|equine|canine|feline)\b/i;
const VAPE_LIQUID = /\b(vape juice|e-?liquids?|vape liquid|vape oil)\b/i;
const VAPE_HARDWARE_WITH_CBD = /\b(pods?|cartridges?|carts?|disposables?|vape pens?)\b/i;
const VAPE_BATTERY = /\b(battery|batteries|charger)\b/i;
const TOPICAL = /\b(balms?|creams?|lotions?|salves?|roll-?ons?|muscle rubs?|serums?|lip balms?|bath bombs?|bath salts?|soaps?|massage oils?|moisturi[sz]ers?)\b/i;
const FOOD = /\b(oils?|tinctures?|drops|capsules?|softgels?|gummies|gummy|hoops|edibles?|chocolates?|honey|sweets|mints?|sprays?|paste|drinks?|coffee)\b/i;

/** Brands with CBD food products on the FSA public list (Validated / Awaiting evidence). */
const FSA_LISTED_BRANDS = ["british cannabis"];

/** Vape pods/cartridges whose lab certificate shows no THC: "<supplierId>:<product handle>". */
const COA_CLEARED = [];

/** What we list, and under which shelf. Returns null to leave the product out. */
function classify(supplier, p) {
  const title = String(p.title || "");
  const type = String(p.product_type || "");
  const vendor = String(p.vendor || "");
  const tags = (Array.isArray(p.tags) ? p.tags : String(p.tags || "").split(",")).join(" ");
  const text = `${title} ${type} ${tags}`;
  if (PET.test(text)) return null;
  if (BANNED.test(`${title} ${type}`)) return null;
  if (/\b(gift card|e-?gift|shipping|insurance|bundle|pack of|starter pack|mystery)\b/i.test(title)) return null;
  if (VAPE_LIQUID.test(text)) return "Vape e-liquids";
  if (VAPE_BATTERY.test(title) && !/\bcbd\b|\d+\s?mg/i.test(title)) return "Vape hardware";
  if (VAPE_HARDWARE_WITH_CBD.test(text)) return COA_CLEARED.includes(`${supplier.id}:${p.handle}`) ? "Vapes" : null;
  if (TOPICAL.test(text)) return "Balms & topicals";
  if (FOOD.test(text)) return FSA_LISTED_BRANDS.includes(vendor.trim().toLowerCase()) ? "Oils & capsules" : null;
  return null; // anything we can't place is left out
}

/* ------------------------------------------------------------------ */
/* Pricing                                                              */
/* ------------------------------------------------------------------ */

const toPence = (gbp) => Math.round(Number(gbp) * 100);

/** What one unit costs us from this supplier, in pence. */
function costPence(supplier, retailPence) {
  return supplier.costBasis === "trade" ? Math.round(retailPence * (1 - supplier.tradeDiscount)) : retailPence;
}

/** Our selling price: supplier price plus markup, rounded up to the next .99. */
function ourPricePence(supplier, retailPence) {
  const raw = retailPence * (1 + supplier.markup);
  return Math.max(99, Math.ceil(raw / 100) * 100 - 1);
}

function deliveryPence(subtotalPence) {
  return subtotalPence >= DELIVERY.freeOverPence ? 0 : DELIVERY.pence;
}

/* ------------------------------------------------------------------ */
/* Catalogue                                                            */
/* ------------------------------------------------------------------ */

const cache = new Map(); // supplierId → { at, products }
const CACHE_MS = 10 * 60 * 1000;

async function fetchSupplierProducts(supplier) {
  const hit = cache.get(supplier.id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.products;
  const all = [];
  for (let page = 1; page <= 6; page++) {
    const r = await fetch(`https://${supplier.domain}/products.json?limit=250&page=${page}`, {
      headers: { accept: "application/json", "user-agent": "PrimeOriginsShop/1.0 (+https://www.primeoriginsglobal.org)" },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) throw new Error(`${supplier.domain} feed ${r.status}`);
    const d = await r.json();
    const list = Array.isArray(d.products) ? d.products : [];
    all.push(...list);
    if (list.length < 250) break;
  }
  cache.set(supplier.id, { at: Date.now(), products: all });
  return all;
}

function strip(html) {
  const t = String(html || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  return t.length > 160 ? `${t.slice(0, 157).trim()}…` : t;
}

/** One supplier product → our listing, or null. Prices are ours; supplier cost stays server-side. */
function toListing(supplier, p) {
  const shelf = classify(supplier, p);
  if (!shelf) return null;
  const variants = (p.variants || [])
    .filter((v) => v.available !== false && Number(v.price) > 0)
    .map((v) => {
      const retail = toPence(v.price);
      return { id: String(v.id), title: v.title && v.title !== "Default Title" ? v.title : "", pricePence: ourPricePence(supplier, retail), _retailPence: retail };
    });
  if (!variants.length) return null;
  return {
    key: `${supplier.id}:${p.handle}`,
    supplier: supplier.id,
    brand: p.vendor && !/^(indoor|outdoor|greenhouse)/i.test(p.vendor) ? p.vendor : supplier.name,
    title: String(p.title || "").trim(),
    shelf,
    image: p.images && p.images[0] ? p.images[0].src : "",
    blurb: strip(p.body_html),
    variants,
  };
}

/** The full legal, priced catalogue. Supplier failures don't break the page; they're reported. */
async function buildCatalogue() {
  const results = await Promise.all(
    SUPPLIERS.filter((s) => s.enabled).map(async (s) => {
      try {
        const products = await fetchSupplierProducts(s);
        const listed = products.map((p) => toListing(s, p)).filter(Boolean);
        return { supplier: s, listed, total: products.length, ok: true };
      } catch (e) {
        return { supplier: s, listed: [], total: 0, ok: false, error: String(e.message || e) };
      }
    }),
  );
  const items = results.flatMap((r) => r.listed);
  const order = ["Vape e-liquids", "Vapes", "Balms & topicals", "Oils & capsules", "Vape hardware"];
  items.sort((a, b) => order.indexOf(a.shelf) - order.indexOf(b.shelf) || a.title.localeCompare(b.title));
  return { items, sources: results.map((r) => ({ id: r.supplier.id, name: r.supplier.name, ok: r.ok, listed: r.listed.length, checked: r.total })) };
}

/** Public shape: no supplier prices. */
function publicCatalogue(cat) {
  return {
    items: cat.items.map((i) => ({ ...i, variants: i.variants.map(({ _retailPence, ...v }) => v) })),
    delivery: DELIVERY,
    sources: cat.sources.map(({ id, name, ok, listed }) => ({ id, name, ok, listed })),
  };
}

module.exports = { SUPPLIERS, DELIVERY, classify, ourPricePence, costPence, deliveryPence, buildCatalogue, publicCatalogue, toListing };
