# pagaia

Public portal for [pagaia.xyz](https://pagaia.xyz), built with React and Vite. It contains the landing page, the Pagaia-Man origin comic, which serves as the manifesto, and the security notes.

## Security notes

The security section is generated at build time by scripts/security-pages.mjs from the JSON files in content/security, one per article. Those files come from the private editorial back office, only for revisions Paolo approved and queued for publication. Each holds the approved Markdown, its rendered HTML and the content digest; the build stops if the content does not match the digest or if the HTML contains anything executable. The generated pages under security/ are plain HTML and are not committed.

## Projects

The projects section (/projects/) lists small open source projects built by an AI agent and reviewed and published by Paolo. Each project has its own public repository, `https://github.com/paologazzola/pagaia-<name>`, and one article in content/projects/<slug>.md: Markdown with a front matter of `title`, `summary`, `date` (YYYY-MM-DD), `repo`, `licence`, `tags` (for example `[security, cli]`), `status` (`active` or `archived`) and an optional `slug`. scripts/projects-pages.mjs renders the pages at build time with a small built-in Markdown renderer, and the build fails on a missing or invalid field, a repository outside that pattern, raw HTML, a link scheme other than https, http or mailto, an image or a duplicate slug. The section is built only when `VITE_PROJECTS` is set; the generated projects/ folder is not committed.

## Game

The game section (/game/) holds Pisolini, a daily logic puzzle. Its generator, solver and hint engine live in src/game/pisolini/engine.js, a plain module with no framework or browser dependency. A puzzle id such as `v1-20261125-m` names the generator version and the seed, so a link with `?p=<id>` always reproduces the same puzzle. Progress is kept only in the browser's localStorage. The page is built only when `VITE_GAME` is set (see below). Run the engine tests with:

```bash
npm test
```

## Local development

Use a Node.js version supported by the locked Vite release and npm. Run:

```bash
npm ci
npm run dev
```

Open the local URL printed by Vite (usually http://localhost:5173). Changes reload automatically.

### Enabled areas and full preview

Which areas are public is set at build time (see `src/shared/sections.js`). By default only
the manifesto is shown; the security section is hidden and the game is announced as "soon"
(work in progress). `VITE_SECURITY=true`, `VITE_PROJECTS=true` and `VITE_GAME=true` enable them. To preview the
whole site, security and game included, with the real content in `content/security/`:

```bash
npm run dev:full       # hot-reloading preview with every area enabled
npm run preview:full   # production-like build and preview, every area enabled
```

Both are served from the development VM. To view them from the workstation over the VPN,
forward the port with SSH and open the local address, for example:

```bash
ssh -L 4173:localhost:4173 pagaia-dev-vpn   # then open http://localhost:4173 (preview:full)
ssh -L 5173:localhost:5173 pagaia-dev-vpn   # then open http://localhost:5173 (dev:full)
```

## Navigation and link check

`npm run check:links -- <baseURL>` crawls a running site; `npm run check:links -- --dist dist` serves a built dist/ locally and crawls that. It starts at `/`, follows every same-origin link in the rendered DOM and the sitemap entries, and reports non-200 pages, links to missing routes, fragment links whose id is missing (a `data-cat` filter key also counts as a target), main-menu entries that some pages lack, console errors, failed assets and sitemap pages that nothing links to (warning). Exit status 1 means errors. External links are not fetched (`--list-external` prints them), and neither is anything a same-origin URL redirects to on another origin: redirects are followed by hand, same-origin only, and in the browser every request to another origin is aborted, with an off-site redirect reported as an error. Other options: `--max-pages`, `--timeout`, `--json`, `--mode auto|browser|static`, `--strict`.

Pages are rendered in headless Chromium through playwright-core, which downloads no browser: install one (Debian: `apt install chromium`) or point `PAGAIA_CHROMIUM` at it. Without a browser, `auto` mode falls back to a static check and says so. The static check reads the served HTML and the href literals in the scripts, and verifies the same-origin scripts, stylesheets, icons, `<img src>` and `srcset` candidates, `<source>`, media posters and the `url(...)` and `@import` references of same-origin CSS (fonts, images); it cannot see console errors, the final DOM or script-drawn menus. A 404 on a route that only a script declares is a warning in static mode and an error with `--strict`, the release profile: release checks should run `--mode browser --strict`. The test in `test/check-links.test.js` uses a small fixture site; its browser part is skipped when no Chromium is found.

## Production build

Run `npm run build` to generate optimized static files in dist/. Use `npm run preview` for a local preview.

## Deployment

Upload dist/ to the chosen static host when deployment has been requested. Depending on the hosting setup, use Netlify CLI (`netlify deploy --prod --dir dist`), Vercel CLI (`vercel --prod`) or rsync to a web server (`rsync -avz dist/ user@server:/var/www/pagaia.xyz/`).
