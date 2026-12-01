// Pahina Lock Kit — client pass maker.
//   POST /api/pass  { "k": "<buyer license key>", "label": "Client name" }  ->  { "pass": "p1..." }
// The app calls this when the buyer creates a client login link. The client opens APP_URL?pass=<pass>.
const L = require('./_lock');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return L.json(req, res, 405, { error: 'method' });
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 4000) break; }
  let d = {}; try { d = JSON.parse(body || '{}'); } catch (e) {}
  const key = String(d.k || '').trim();
  if (!key || key.length > 200) return L.json(req, res, 401, { error: 'missing_key' });
  if (!L.allowed(key)) return L.json(req, res, 403, { error: 'wrong_product' });
  const v = await L.verify(key);
  if (v.error) return L.json(req, res, 503, { error: 'license_server_unreachable' });
  if (!v.valid) return L.json(req, res, 403, { error: v.reason || 'invalid_key' });
  const pass = L.makePass(key, d.label);
  if (!pass) return L.json(req, res, 500, { error: 'not_configured' });
  return L.json(req, res, 200, { pass });
};
