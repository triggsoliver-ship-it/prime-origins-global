/** GET /api/region: which version of the CBD page a visitor gets. US visitors get "us"; everyone else gets "uk". */
module.exports = (req, res) => {
  const country = String(req.headers["x-vercel-ip-country"] || "").toUpperCase();
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Vary", "x-vercel-ip-country");
  return res.status(200).json({ region: country === "US" ? "us" : "uk", country: country || null });
};
