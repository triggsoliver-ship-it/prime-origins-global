/**
 * POST /api/shop-checkout  { lines: [{ key, variantId, qty }], over18: true }
 * Re-prices every line from the live catalogue (never trusts the browser), then opens a Stripe Checkout page.
 */
const { buildCatalogue, costPence, deliveryPence, DELIVERY, SUPPLIERS } = require("./_shop");
const { stripe } = require("./_stripe");

const MAX_LINES = 30;
const MAX_QTY = 20;

function origin(req) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "www.primeoriginsglobal.org");
  const allowed = /^(www\.)?primeoriginsglobal\.org$|\.vercel\.app$|^localhost(:\d+)?$/;
  const safe = allowed.test(host) ? host : "www.primeoriginsglobal.org";
  return `${safe.startsWith("localhost") ? "http" : "https"}://${safe}`;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ error: "Card payments are being switched on. Please try again soon." });
  const body = typeof req.body === "string" ? safeJson(req.body) : req.body || {};
  if (body.over18 !== true) return res.status(400).json({ error: "Please confirm you're 18 or over." });
  const raw = Array.isArray(body.lines) ? body.lines.slice(0, MAX_LINES + 1) : [];
  if (!raw.length) return res.status(400).json({ error: "Your basket is empty." });
  if (raw.length > MAX_LINES) return res.status(400).json({ error: `Please keep it to ${MAX_LINES} products per order.` });

  try {
    const cat = await buildCatalogue();
    const byKey = new Map(cat.items.map((i) => [i.key, i]));
    const lineItems = [];
    let subtotal = 0;
    for (const ln of raw) {
      const item = byKey.get(String(ln.key || ""));
      const variant = item && item.variants.find((v) => v.id === String(ln.variantId || ""));
      const qty = Math.floor(Number(ln.qty));
      if (!item || !variant) return res.status(409).json({ error: "Something in your basket is no longer available. Please refresh the page." });
      if (!(qty >= 1 && qty <= MAX_QTY)) return res.status(400).json({ error: `Quantities must be between 1 and ${MAX_QTY}.` });
      const supplier = SUPPLIERS.find((s) => s.id === item.supplier);
      const cost = costPence(supplier, variant._retailPence);
      subtotal += variant.pricePence * qty;
      lineItems.push({
        quantity: qty,
        price_data: {
          currency: "gbp",
          unit_amount: variant.pricePence,
          product_data: {
            name: `${item.title}${variant.title ? ` – ${variant.title}` : ""}`.slice(0, 250),
            images: item.image && /^https:\/\//.test(item.image) ? { 0: item.image } : undefined,
            metadata: { supplier: item.supplier, supplier_name: supplier.name, supplier_domain: supplier.domain, key: item.key, variant_id: variant.id, cost_pence: String(cost) },
          },
        },
      });
    }
    const base = origin(req);
    const delivery = deliveryPence(subtotal);
    const session = await stripe("POST", "/checkout/sessions", {
      mode: "payment",
      locale: "en-GB",
      // Physical goods sold by us: Stripe's Managed Payments (Stripe as seller) is on by default on this account and must be off here.
      managed_payments: { enabled: "false" },
      success_url: `${base}/cbd-thanks.html?order={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/cbd.html#shop`,
      line_items: Object.fromEntries(lineItems.map((li, i) => [i, li])),
      shipping_address_collection: { allowed_countries: { 0: "GB" } },
      shipping_options: { 0: { shipping_rate_data: { type: "fixed_amount", display_name: delivery ? DELIVERY.label : `${DELIVERY.label} (free over £${DELIVERY.freeOverPence / 100})`, fixed_amount: { amount: delivery, currency: "gbp" } } } },
      phone_number_collection: { enabled: "true" },
      custom_text: { submit: { message: "By paying you confirm you're 18 or over. Orders are dispatched by our UK fulfilment partner." } },
      metadata: { shop: "cbd", over18: "confirmed" },
      payment_intent_data: { metadata: { shop: "cbd" } },
    });
    return res.status(200).json({ url: session.url });
  } catch (e) {
    console.error("checkout", e);
    return res.status(502).json({ error: "We couldn't start the payment. Please try again." });
  }
};

function safeJson(s) {
  try { return JSON.parse(s); } catch { return {}; }
}
