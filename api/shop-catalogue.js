/** GET /api/shop-catalogue: the legal, priced product list for the CBD shop (our prices only). */
const { buildCatalogue, publicCatalogue } = require("./_shop");

module.exports = async (req, res) => {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    const cat = await buildCatalogue();
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).json({ ...publicCatalogue(cat), checkoutReady: Boolean(process.env.STRIPE_SECRET_KEY) });
  } catch (e) {
    console.error("catalogue", e);
    return res.status(500).json({ error: "The shop couldn't load right now." });
  }
};
