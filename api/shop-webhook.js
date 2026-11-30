/**
 * POST /api/shop-webhook — Stripe calls this when a customer has paid.
 * Sends the drop-ship order: to you (with costs and margin) and, once a supplier has agreed to drop-ship and
 * SUPPLIER_EMAIL_<ID> is set (e.g. SUPPLIER_EMAIL_ORIGINALS), straight to that supplier (no prices, just items and address).
 * Each paid order is sent once: the payment is marked dropship_sent=yes afterwards, so Stripe retries don't duplicate it.
 *
 * Settings (Vercel → project → Environment Variables): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY,
 * ORDER_EMAIL (where orders go, default oliver@primeorigins.org), EMAIL_FROM (a sender on a domain verified in Resend).
 */
const { SUPPLIERS } = require("./_shop");
const { stripe, verifySignature } = require("./_stripe");

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const gbp = (p) => `£${(p / 100).toFixed(2)}`;

async function readRaw(req) {
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString("utf8");
}

async function sendEmail({ to, subject, html, text, replyTo }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM || "Prime Origins <noreply@notify.primeorigins.org>", to: [to], subject, html, text, reply_to: replyTo }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
}

/** Address block from either Stripe API shape. */
function shipTo(session) {
  const sd = session.shipping_details || (session.collected_information && session.collected_information.shipping_details) || {};
  const a = sd.address || {};
  const c = session.customer_details || {};
  return {
    name: sd.name || c.name || "",
    lines: [a.line1, a.line2, a.city, a.state, a.postal_code, a.country].filter(Boolean),
    email: c.email || "",
    phone: c.phone || "",
  };
}

function buildOrder(session, lineItems) {
  const groups = new Map();
  for (const li of lineItems) {
    const product = (li.price && li.price.product) || {};
    const md = product.metadata || {};
    const supplier = SUPPLIERS.find((s) => s.id === md.supplier) || { id: md.supplier || "unknown", name: md.supplier || "Unknown supplier", domain: "" };
    const handle = String(md.key || "").split(":")[1] || "";
    const qty = li.quantity || 1;
    const line = {
      name: li.description || product.name || "Item",
      qty,
      salePence: li.amount_total != null ? li.amount_total : (li.price ? li.price.unit_amount * qty : 0),
      costPence: Number(md.cost_pence || 0) * qty,
      url: supplier.domain && handle ? `https://${supplier.domain}/products/${handle}${md.variant_id ? `?variant=${md.variant_id}` : ""}` : "",
    };
    if (!groups.has(supplier.id)) groups.set(supplier.id, { supplier, lines: [] });
    groups.get(supplier.id).lines.push(line);
  }
  return [...groups.values()];
}

function ownerEmail(session, groups, to) {
  const ref = session.id.slice(-8).toUpperCase();
  const shipping = (session.shipping_cost && session.shipping_cost.amount_total) || 0;
  const sale = groups.reduce((s, g) => s + g.lines.reduce((t, l) => t + l.salePence, 0), 0);
  const cost = groups.reduce((s, g) => s + g.lines.reduce((t, l) => t + l.costPence, 0), 0);
  const margin = sale - cost;
  const supplierBlocks = groups.map((g) => {
    const auto = process.env[`SUPPLIER_EMAIL_${g.supplier.id.toUpperCase()}`];
    const rows = g.lines.map((l) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${l.url ? `<a href="${esc(l.url)}">${esc(l.name)}</a>` : esc(l.name)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${l.qty}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${gbp(l.costPence)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${gbp(l.salePence)}</td></tr>`).join("");
    return `<h3 style="margin:22px 0 6px">${esc(g.supplier.name)}${auto ? " — sent to the supplier automatically" : " — place this order with the supplier"}</h3>
<table style="border-collapse:collapse;width:100%;font-size:14px"><tr><th align="left" style="padding:6px 8px">Item (link opens it on their site)</th><th align="right" style="padding:6px 8px">Qty</th><th align="right" style="padding:6px 8px">Our cost</th><th align="right" style="padding:6px 8px">Customer paid</th></tr>${rows}</table>`;
  }).join("");
  const t = shipTo(session);
  const html = `<div style="font-family:Arial,sans-serif;color:#17271e;max-width:640px">
<h2 style="margin:0 0 6px">New CBD order ${ref}: ${gbp(session.amount_total || 0)}</h2>
<p style="margin:0 0 12px">Paid by card. Ship to the customer's address below, using the customer's name.</p>
<p style="margin:0 0 4px"><b>Ship to</b><br>${esc(t.name)}<br>${t.lines.map(esc).join("<br>")}<br>${esc(t.phone)}<br>${esc(t.email)}</p>
${supplierBlocks}
<p style="margin:18px 0 0"><b>Products ${gbp(sale)}</b> · cost ${gbp(cost)} · <b>margin ${gbp(margin)}</b> · delivery charged ${gbp(shipping)}<br><span style="color:#666;font-size:12px">Margin is before card fees and any delivery the supplier charges you. Customer confirmed they're 18 or over. Stripe session ${esc(session.id)}.</span></p></div>`;
  const text = `New CBD order ${ref}: ${gbp(session.amount_total || 0)}\nShip to: ${t.name}, ${t.lines.join(", ")}, ${t.phone}, ${t.email}\n\n${groups.map((g) => `${g.supplier.name}:\n${g.lines.map((l) => `- ${l.qty} × ${l.name} (cost ${gbp(l.costPence)}, paid ${gbp(l.salePence)}) ${l.url}`).join("\n")}`).join("\n\n")}\n\nMargin ${gbp(margin)} before card fees and supplier delivery.`;
  return { to, subject: `New CBD order ${ref} (${gbp(session.amount_total || 0)}): ${groups.map((g) => g.supplier.name).join(" + ")}`, html, text, replyTo: t.email || undefined };
}

function supplierEmail(session, group, to) {
  const ref = session.id.slice(-8).toUpperCase();
  const t = shipTo(session);
  const rows = group.lines.map((l) => `<li>${l.qty} × ${l.url ? `<a href="${esc(l.url)}">${esc(l.name)}</a>` : esc(l.name)}</li>`).join("");
  const html = `<div style="font-family:Arial,sans-serif;color:#17271e;max-width:600px"><h2 style="margin:0 0 8px">Drop-ship order PO-${ref} from Prime Origins</h2>
<p>Please dispatch to:</p><p><b>${esc(t.name)}</b><br>${t.lines.map(esc).join("<br>")}<br>${esc(t.phone)}</p><ul>${rows}</ul>
<p>Please invoice Prime Origins as agreed and reply with the tracking number. No prices or marketing in the parcel, please.</p></div>`;
  const text = `Drop-ship order PO-${ref} from Prime Origins\nDispatch to: ${t.name}, ${t.lines.join(", ")}, ${t.phone}\n${group.lines.map((l) => `${l.qty} × ${l.name} ${l.url}`).join("\n")}\nPlease invoice Prime Origins as agreed and reply with tracking.`;
  return { to, subject: `Drop-ship order PO-${ref} – Prime Origins`, html, text, replyTo: process.env.ORDER_EMAIL || "oliver@primeorigins.org" };
}

async function handle(event) {
  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)) return "ignored";
  const session = event.data.object;
  if (!session.metadata || session.metadata.shop !== "cbd") return "not a shop order";
  if (session.payment_status !== "paid") return "not paid yet";
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent && session.payment_intent.id;
  const pi = piId ? await stripe("GET", `/payment_intents/${piId}`) : null;
  if (pi && pi.metadata && pi.metadata.dropship_sent === "yes") return "already sent";

  const items = await stripe("GET", `/checkout/sessions/${session.id}/line_items`, { limit: 100, expand: { 0: "data.price.product" } });
  const full = await stripe("GET", `/checkout/sessions/${session.id}`);
  const groups = buildOrder(full, items.data || []);
  const owner = process.env.ORDER_EMAIL || "oliver@primeorigins.org";
  await sendEmail(ownerEmail(full, groups, owner));
  for (const g of groups) {
    const to = process.env[`SUPPLIER_EMAIL_${g.supplier.id.toUpperCase()}`];
    if (to) await sendEmail(supplierEmail(full, g, to));
  }
  if (piId) await stripe("POST", `/payment_intents/${piId}`, { metadata: { dropship_sent: "yes" } });
  return "sent";
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const raw = await readRaw(req);
  if (!verifySignature(raw, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET)) return res.status(400).json({ error: "Bad signature" });
  let event;
  try { event = JSON.parse(raw); } catch { return res.status(400).json({ error: "Bad body" }); }
  try {
    const result = await handle(event);
    return res.status(200).json({ ok: true, result });
  } catch (e) {
    // Non-200 makes Stripe retry later, so a failed email isn't a lost order.
    console.error("webhook", e);
    return res.status(500).json({ error: "Order email failed; Stripe will retry." });
  }
};

module.exports.config = { api: { bodyParser: false } };
module.exports._test = { buildOrder, ownerEmail, supplierEmail, shipTo, handle };
