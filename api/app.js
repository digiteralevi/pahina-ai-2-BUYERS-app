// Pahina Lock Kit — protected app delivery.
//   GET /api/app?k=<license key>   -> the app, only for keys the license server accepts (and this app allows)
//   GET /api/app?p=<client pass>   -> the app for a buyer's client (pass made by /api/pass; dies with the key)
// The public index.html is only a lock screen; without a valid key or pass there is no app to copy.
const fs = require('fs');
const path = require('path');
const L = require('./_lock');

// Extra locked pages (lock.json "pages": { "setup.html": "setup" }) are served with &page=setup from api/_core/setup.min.html.
const PAGES = Object.values(L.CONFIG.pages || {});
const cache = {};
const appHtml = (page) => (cache[page] || (cache[page] = fs.readFileSync(path.join(__dirname, '_core', page + '.min.html'), 'utf8')));

module.exports = async (req, res) => {
  if (req.method !== 'GET') return L.json(req, res, 405, { valid: false, reason: 'method' });
  const q = new URL(req.url, 'http://x').searchParams;
  const pg = String(q.get('page') || '');
  const page = pg && PAGES.includes(pg) ? pg : 'app';
  let key = String(q.get('k') || '').trim();
  let via = 'key';
  const pass = String(q.get('p') || '').trim();
  const w = String(q.get('w') || '').trim();
  if (!key && !pass && w) {
    if (w.length > 4000) return L.json(req, res, 400, { valid: false, reason: 'invalid_link' });
    const v = await L.verifyWorkspace(w);
    if (v.error) return L.json(req, res, 503, { valid: false, reason: 'license_server_unreachable' });
    if (!v.valid) return L.json(req, res, 403, { valid: false, reason: v.reason || 'invalid_link' });
    return L.send(req, res, 200, 'text/html; charset=utf-8', L.stamp(appHtml(page), 'workspace:' + v.id, 'workspace'), 'private, max-age=21600');
  }
  if (!key && pass) {
    const p = L.readPass(pass);
    if (!p) return L.json(req, res, 403, { valid: false, reason: 'invalid_pass' });
    key = p.key; via = 'pass:' + (p.label || '');
  }
  if (!key || key.length > 200) return L.json(req, res, 401, { valid: false, reason: 'missing_key' });
  if (!L.allowed(key)) return L.json(req, res, 403, { valid: false, reason: 'wrong_product' });
  const v = await L.verify(key);
  if (v.error) return L.json(req, res, 503, { valid: false, reason: 'license_server_unreachable' });
  if (!v.valid) return L.json(req, res, 403, { valid: false, reason: v.reason || 'invalid_key' });
  let html;
  try { html = L.stamp(appHtml(page), key, via); } catch (e) { return L.json(req, res, 500, { valid: false, reason: 'app_missing' }); }
  return L.send(req, res, 200, 'text/html; charset=utf-8', html, 'private, max-age=21600');
};
