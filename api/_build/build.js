// Pahina Lock Kit — build.
//   node api/_build/build.js
// Reads api/_core/app.html (the real app, never public) and api/_core/public.html (optional customer pages),
// minifies every inline <script>, and writes app.min.html / public.min.html next to them.
// Then regenerates the public lock screen index.html from api/_core/lock.json.
// Needs terser:  npm i --no-save terser@5   (or NODE_PATH pointing to it)
const fs = require('fs');
const path = require('path');
const { minify } = require('terser');
const CORE = path.join(__dirname, '..', '_core');
const ROOT = path.join(__dirname, '..', '..');
const cfg = JSON.parse(fs.readFileSync(path.join(CORE, 'lock.json'), 'utf8'));

async function minHtml(src) {
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let out = '', last = 0, m, n = 0;
  while ((m = re.exec(src))) {
    const attrs = m[1] || '';
    let code = m[2];
    out += src.slice(last, m.index);
    last = re.lastIndex;
    const skip = (cfg.keep || []).some((k) => code.includes(k)) || /\bsrc\s*=/i.test(attrs) || /type\s*=\s*["']?(application\/(ld\+)?json|text\/template|text\/plain|importmap)/i.test(attrs) || !code.trim();
    if (!skip) {
      const isModule = /type\s*=\s*["']?module/i.test(attrs);
      try {
        const r = await minify(code, { module: isModule, compress: { passes: 2, evaluate: false }, mangle: true, format: { comments: false } });
        if (r.code) { code = r.code.replace(/<\/script/gi, '<\\/script'); n++; }
      } catch (e) { console.warn('  kept one script unminified:', e.message.split('\n')[0]); }
    }
    out += '<script' + attrs + '>' + code + '</script>';
  }
  out += src.slice(last);
  return { html: out, scripts: n };
}

(async () => {
  const pairs = [['app.html', 'app.min.html'], ['public.html', 'public.min.html']].concat(Object.values(cfg.pages || {}).map((n) => [n + '.html', n + '.min.html']));
  for (const [inp, outp] of pairs) {
    const f = path.join(CORE, inp);
    if (!fs.existsSync(f)) continue;
    const r = await minHtml(fs.readFileSync(f, 'utf8'));
    fs.writeFileSync(path.join(CORE, outp), r.html);
    console.log(`${outp}: ${(r.html.length / 1024).toFixed(0)} KB, ${r.scripts} scripts minified`);
  }
  // Extra public pages that must stay open (live demo, picture guide): source in api/_core/<file>, minified copy at the root.
  for (const f of cfg.openFiles || []) {
    const src = path.join(CORE, f);
    if (!fs.existsSync(src)) { console.warn('  missing', f); continue; }
    const r = await minHtml(fs.readFileSync(src, 'utf8'));
    fs.writeFileSync(path.join(ROOT, f), r.html);
    console.log(`${f}: ${(r.html.length / 1024).toFixed(0)} KB (open page, minified)`);
  }
  if (cfg.open) { // free app: no lock, the public page is the minified build
    fs.copyFileSync(path.join(CORE, 'app.min.html'), path.join(ROOT, 'index.html'));
    console.log('index.html = minified app (open app, no license)');
    return;
  }
  const tpl = fs.readFileSync(path.join(__dirname, 'lock-template.html'), 'utf8');
  const lockFor = (pageId) => tpl
    .replace(/__NAME__/g, cfg.name)
    .replace('__PH__', cfg.placeholder || 'FC-XXXX-XXXX-XXXX')
    .replace(/__TAGLINE__/g, cfg.tagline || 'Licensed software by Digitera Levi')
    .replace('__CONFIG__', JSON.stringify({ app: cfg.app, page: pageId || '', caches: cfg.caches || [], publicHash: cfg.publicHash || [], publicParams: cfg.publicParams || [], hasPublic: fs.existsSync(path.join(CORE, 'public.html')), help: cfg.help || '', seed: cfg.seed || [], workspace: cfg.workspace ? { param: cfg.workspace.param || 'c', store: cfg.workspace.store || '', storeWhole: !!cfg.workspace.storeWhole } : null }))
    .replace('__BUILD__', Date.now().toString(36));
  fs.writeFileSync(path.join(ROOT, 'index.html'), lockFor(''));
  console.log('index.html (lock screen) written');
  for (const [file, id] of Object.entries(cfg.pages || {})) { fs.writeFileSync(path.join(ROOT, file), lockFor(id)); console.log(file + ' (lock screen) written'); }
})();
