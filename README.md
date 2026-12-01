# PAHINA_AI
## Code protection (since Dec 1, 2026)
- Source files live in `api/_core/` (`app.html` = main app, `setup.html` = setup wizard, `guide.html` = picture guide). They are never served directly.
- `index.html` and `setup.html` at the root are lock screens. They open the app for a Pahina license key, or for a `?c=` link whose Supabase has Pahina AI installed (the chat page for customers, the admin and the wizard for owners and team). The root `guide.html` is the minified guide (open).
- After every change: `npm i --no-save terser@5` (once), then `node api/_build/build.js`. Commit `api/_core/*`, `index.html`, `setup.html` and `guide.html` together.
