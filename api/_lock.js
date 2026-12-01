// Pahina Lock Kit — shared helpers (license check, client passes, watermark).
// Files that start with "_" in /api are helpers, not public endpoints.
//
// Env (Vercel → Project → Settings → Environment Variables):
//   PAHINA_LOCK_SECRET  same value in every Pahina app (client passes made in one app open in another)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const WORKER = 'https://funnelcraft-license.marianolevi25.workers.dev';
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '_core', 'lock.json'), 'utf8'));
const OK_TTL = 10 * 60 * 1000;
const BAD_TTL = 60 * 1000;
const seen = new Map();

function secret(tag) {
  const s = process.env.PAHINA_LOCK_SECRET || '';
  if (!s) return null;
  return crypto.createHash('sha256').update(tag + ':' + s).digest();
}
const b64u = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function seal(tag, obj) {
  const k = secret(tag); if (!k) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return b64u(Buffer.concat([iv, c.getAuthTag(), ct]));
}
function open(tag, code) {
  const k = secret(tag); if (!k) return null;
  try {
    const raw = unb64u(code);
    if (raw.length < 29) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
  } catch (e) { return null; }
}

/** Is this key allowed in this app? (CONFIG.allow is a regex; empty = any valid key) */
function allowed(key) {
  if (!CONFIG.allow) return true;
  return new RegExp(CONFIG.allow, 'i').test(key);
}

async function verify(key) {
  const now = Date.now();
  // Owner keys (Levi's own) are listed in lock.json as sha256 hashes, never in plain text.
  if ((CONFIG.owners || []).length && CONFIG.owners.includes(crypto.createHash('sha256').update(key).digest('hex'))) return { valid: true, owner: true, at: now };
  const c = seen.get(key);
  if (c && now - c.at < (c.valid ? OK_TTL : BAD_TTL)) return c;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(WORKER + '?key=' + encodeURIComponent(key), { signal: ctl.signal });
    if (!r.ok && r.status >= 500) return { error: true };
    const d = await r.json();
    const out = { valid: !!(d && d.valid), reason: (d && d.reason) || '', at: now };
    seen.set(key, out);
    if (seen.size > 2000) seen.clear();
    return out;
  } catch (e) {
    return { error: true };
  } finally { clearTimeout(t); }
}

/** Workspace link (team members, clients and customers of database-based apps): the link's database must have this app installed.
 *  The install code (SQL, Apps Script, rules) is only given out inside licensed apps, so a copied app cannot get a working database.
 *  lock.json "workspace.modes": { "supabase": ["rpc:fn", "table"], "firebase": ["collection"], "sheet": "text the script's page must contain" } */
const wsSeen = new Map();
function wsModes() { const ws = CONFIG.workspace || {}; const m = Object.assign({}, ws.modes || {}); if (ws.probe && !m.supabase) m.supabase = ws.probe; return m; }
async function verifyWorkspace(w) {
  const modes = wsModes(); if (!Object.keys(modes).length) return { valid: false, reason: 'no_workspace' };
  let cfg; try { cfg = JSON.parse(Buffer.from(String(w).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch (e) { return { valid: false, reason: 'invalid_link' }; }
  if (!cfg || typeof cfg !== 'object') return { valid: false, reason: 'invalid_link' };
  if (cfg.url && !cfg.mode) cfg = { mode: 'supabase', supabase: cfg };
  const mode = cfg.mode || (cfg.supabase ? 'supabase' : cfg.firebase ? 'firebase' : cfg.sheet ? 'sheet' : '');
  if (!modes[mode]) return { valid: false, reason: 'invalid_link' };
  let id = '', probes = [];
  if (mode === 'supabase') {
    const c = cfg.supabase || {}; const url = String(c.url || '').replace(/\/+$/, ''), anon = String(c.anonKey || c.key || '');
    if (!/^https:\/\/[a-z0-9]{10,40}\.supabase\.co$/i.test(url) || !anon || anon.length > 1000) return { valid: false, reason: 'invalid_link' };
    id = url; const h = { apikey: anon, Authorization: 'Bearer ' + anon, 'Content-Type': 'application/json' };
    probes = [].concat(modes.supabase).map((t) => /^rpc:/.test(t) ? [url + '/rest/v1/rpc/' + t.slice(4), { method: 'POST', headers: h, body: '{}' }] : [url + '/rest/v1/' + t + '?select=*&limit=0', { headers: h }]);
  } else if (mode === 'firebase') {
    const c = cfg.firebase || {}; const pid = String(c.projectId || ''), key = String(c.apiKey || '');
    if (!/^[a-z0-9-]{4,40}$/.test(pid) || !/^[A-Za-z0-9_-]{20,60}$/.test(key)) return { valid: false, reason: 'invalid_link' };
    id = 'fb:' + pid;
    probes = [].concat(modes.firebase).map((col) => ['https://firestore.googleapis.com/v1/projects/' + pid + '/databases/(default)/documents/' + col + '?pageSize=1&key=' + key, {}]);
  } else if (mode === 'sheet') {
    const url = String((cfg.sheet && cfg.sheet.url) || '').trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,120}\/exec$/.test(url)) return { valid: false, reason: 'invalid_link' };
    id = url; probes = [[url, { redirect: 'follow' }, String(modes.sheet === true ? '' : modes.sheet)]];
  }
  const now = Date.now(), c0 = wsSeen.get(id);
  if (c0 && now - c0.at < (c0.valid ? OK_TTL : BAD_TTL)) return c0;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
  try {
    let ok = false;
    for (const [u, o, must] of probes) {
      const r = await fetch(u, Object.assign({ signal: ctl.signal }, o));
      if (r.status >= 500) continue;
      if (r.ok) { if (must) { const txt = await r.text(); if (!txt.includes(must)) continue; } ok = true; break; }
    }
    const out = { valid: ok, reason: ok ? '' : 'not_installed', at: now, id: id.replace(/^https:\/\/|\.supabase\.co$/g, '').slice(0, 80) };
    wsSeen.set(id, out); if (wsSeen.size > 2000) wsSeen.clear();
    return out;
  } catch (e) { return { error: true }; } finally { clearTimeout(t); }
}

/** Client pass: lets a buyer's client open the app without seeing the buyer's key. Stops working if the key is revoked. */
function makePass(key, label) { const p = seal('pahina-pass-v1', { k: key, l: String(label || '').slice(0, 60), t: Date.now() }); return p ? 'p1' + p : ''; }
function readPass(pass) {
  pass = String(pass || '').trim();
  if (pass.slice(0, 2) !== 'p1') return null;
  const j = open('pahina-pass-v1', pass.slice(2));
  return j && j.k ? { key: j.k, label: j.l || '', at: j.t } : null;
}

/** Watermark: the buyer's key, encrypted, placed in 3 spots of the delivered app. */
function stamp(html, key, via) {
  const code = seal('pahina-wm-v1', { k: key, v: via || 'key', t: Date.now() });
  if (!code) return html;
  const c = 'r2' + code;
  return html
    .replace(/<html\b/i, '<html data-rev="' + c + '"')
    .replace(/<style>/i, '<style>:root{--pc-build-seed:"' + c + '"}')
    .replace(/<script>/i, '<script>var PAHINA_ASSET_REV="' + c + '";');
}
function readStamp(code) { code = String(code || '').trim(); return code.slice(0, 2) === 'r2' ? open('pahina-wm-v1', code.slice(2)) : null; }

function send(req, res, status, type, body, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', cache || 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Vary', 'Accept-Encoding');
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  if (raw.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(require('zlib').gzipSync(raw, { level: 6 }));
  }
  return res.end(raw);
}
const json = (req, res, status, obj) => send(req, res, status, 'application/json; charset=utf-8', JSON.stringify(obj));

module.exports = { CONFIG, verify, verifyWorkspace, allowed, makePass, readPass, stamp, readStamp, send, json };
