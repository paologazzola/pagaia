#!/usr/bin/env node
// Navigation and link check for the public site.
//
//   node scripts/check-links.mjs <baseURL>        crawl a running site (live or preview)
//   node scripts/check-links.mjs --dist <dir>     serve a built dist/ locally and crawl it
//
// Options: --mode auto|browser|static (default auto), --strict, --max-pages N (default 120),
// --timeout MS per page (default 15000), --browser PATH, --list-external, --json.
// --strict is the release profile: in static mode a 404 on a route that only a script declares
// is an error (it is a warning otherwise, because the static check cannot see the final DOM).
//
// Browser mode renders every page in headless Chromium (playwright-core), so menus and
// links that the JavaScript draws are checked as a visitor sees them. Static mode needs no
// browser: it reads the served HTML and also collects the href literals declared in the
// page's scripts, and it checks the same-origin images, srcset candidates, media posters, icons
// and the url(...) references of same-origin CSS (fonts, images); it cannot see console errors
// or the final DOM. Auto uses the browser when
// one is found and the static check otherwise (with a warning).
//
// The crawl starts at / and follows every same-origin link found in the rendered DOM (a, area,
// elements with href or data-href), then adds the pages listed in /sitemap.xml. External links
// are never fetched, and neither is anything a same-origin URL redirects to on another origin:
// redirects are followed by hand, same-origin only, and the browser aborts every request to
// another origin and reports an off-site redirect as an error. Exit status: 0 no errors (warnings allowed), 1 errors, 2 usage or setup.
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.xml': 'application/xml', '.txt': 'text/plain', '.woff2': 'font/woff2', '.woff': 'font/woff',
}

// A static server for a built dist/: directory index, plain 404, no single-page fallback,
// like the production host.
export function serveDir(dir) {
  const root = resolve(dir)
  const server = createServer((req, res) => {
    let path
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { path = '/' }
    let file = normalize(join(root, path))
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end('forbidden'); return }
    try { if (statSync(file).isDirectory()) file = join(file, 'index.html') } catch { /* 404 below */ }
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return }
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }).end(readFileSync(file))
  })
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(done => { server.closeAllConnections?.(); server.close(done) }),
  })))
}

export function findBrowser(explicit) {
  const wanted = [explicit, process.env.PAGAIA_CHROMIUM, process.env.CHROME_PATH, process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH].filter(Boolean)
  for (const p of wanted) if (existsSync(p)) return p
  for (const name of ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome', 'chrome']) {
    for (const dir of (process.env.PATH || '').split(delimiter)) {
      const p = join(dir, name)
      if (dir && existsSync(p) && statSync(p).isFile()) return p
    }
  }
  return null
}

const decodeEntities = s => s.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" })[e])
const safeDecode = s => { try { return decodeURIComponent(s) } catch { return s } }
const MAX_HOPS = 5
const trunc = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

// ---- static page reading -------------------------------------------------------------

function attrs(tag) {
  const out = {}
  for (const m of tag.matchAll(/([^\s=<>"'/]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1].toLowerCase()] ??= decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  return out
}

function staticLinks(html) {
  const links = []
  const blocks = (name) => [...html.matchAll(new RegExp(`<${name}\\b[\\s\\S]*?</${name}>`, 'gi'))].map(m => [m.index, m.index + m[0].length])
  const navAll = [...html.matchAll(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi)]
  const head0 = blocks('header')
  const nav = navAll.filter(m => /aria-label\s*=\s*["']Main["']/i.test(m[0].slice(0, m[0].indexOf('>'))) || head0.some(([a, b]) => m.index >= a && m.index < b)).map(m => [m.index, m.index + m[0].length])
  const subnav = blocks('nav'), foot = blocks('footer'), head = blocks('header')
  const within = (ranges, i) => ranges.some(([a, b]) => i >= a && i < b)
  for (const m of html.matchAll(/<(a|area|button)\b([^>]*)>([\s\S]*?(?=<\/\1>|$))?/gi)) {
    const a = attrs(m[2])
    const href = a.href ?? a['data-href']
    if (href == null) continue
    const text = decodeEntities((m[3] || '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()
    const group = within(nav, m.index) ? 'nav' : within(subnav, m.index) ? 'subnav' : within(foot, m.index) ? 'footer' : within(head, m.index) ? 'header' : 'body'
    links.push({ href, text: text || a['aria-label'] || '', group, declared: false })
  }
  return { links, hasNav: nav.length > 0, hasFooter: foot.length > 0 }
}

function staticIds(html) {
  const ids = new Set()
  for (const m of html.matchAll(/<[a-z][^>]*>/gi)) {
    const a = attrs(m[0])
    if (a.id) ids.add(a.id)
    if (a.name && /^<a\b/i.test(m[0])) ids.add(a.name)
    if (a['data-cat']) ids.add(`\0cat:${a['data-cat']}`)
  }
  return ids
}

// ---- the check -----------------------------------------------------------------------

export async function checkSite({ base, mode = 'auto', strict = false, maxPages = 120, timeout = 15000, browserPath, log = () => {} }) {
  const origin = new URL(base).origin
  const issues = []
  const add = (severity, kind, page, detail) => issues.push({ severity, kind, page, detail })
  const external = new Map()
  const pages = new Map()      // url -> record
  const sources = new Map()    // url -> [{from, text}]
  let browser = null, context = null, usedMode = 'static'

  if (mode !== 'static') {
    const exe = findBrowser(browserPath)
    if (!exe) {
      if (mode === 'browser') throw Object.assign(new Error('no Chromium found: install it (Debian: apt install chromium) or set PAGAIA_CHROMIUM'), { setup: true })
      add('warning', 'no-browser', '', 'no Chromium found: using the static check, so JavaScript-rendered menus, console errors and the final DOM are not verified (Debian: apt install chromium)')
    } else {
      const { chromium } = await import('playwright-core')
      const args = process.getuid?.() === 0 ? ['--no-sandbox'] : []
      browser = await chromium.launch({ executablePath: exe, headless: true, args })
      context = await browser.newContext({ ignoreHTTPSErrors: false, serviceWorkers: 'block' })
      usedMode = 'browser'
    }
  }

  const key = u => { const x = new URL(u); x.hash = ''; return x.href }
  const classify = (href, from) => {
    let u
    try { u = new URL(href, from) } catch { return { skip: true } }
    if (!/^https?:$/.test(u.protocol)) return { skip: true }
    if (u.origin !== origin) return { external: u.href }
    // Cloudflare rewrites mailto: links into /cdn-cgi/ URLs that its script undoes in a browser.
    if (u.pathname.startsWith('/cdn-cgi/')) return { skip: true }
    return { url: key(u), hash: u.hash.slice(1) }
  }

  // Redirects are followed by hand: only to the same origin, at most MAX_HOPS. A redirect to
  // another origin is not requested; the result carries it in `off`.
  async function fetchRec(url) {
    let cur = url
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const r = await fetch(cur, { signal: AbortSignal.timeout(timeout), redirect: 'manual', headers: { 'user-agent': 'pagaia-check-links' } })
      const loc = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null
      if (loc == null) {
        const type = r.headers.get('content-type') || ''
        return { r, type, html: /html/i.test(type), finalUrl: cur }
      }
      await r.arrayBuffer().catch(() => {})
      let next
      try { next = new URL(loc, cur) } catch { throw new Error(`invalid redirect Location "${trunc(loc, 80)}"`) }
      if (!/^https?:$/.test(next.protocol) || next.origin !== origin) return { r, type: '', html: false, finalUrl: cur, off: next.href }
      cur = next.href
    }
    throw new Error(`more than ${MAX_HOPS} redirects`)
  }

  // Browser visit: returns a page record. Non-HTML targets (by extension) go through fetch.
  async function visitBrowser(url) {
    const rec = { url, status: 0, html: false, ids: new Set(), links: [], nav: null, footer: null, problems: [] }
    if (/\.[a-z0-9]{2,5}$/i.test(new URL(url).pathname) && !/\.html?$/i.test(new URL(url).pathname)) {
      try { const f = await fetchRec(url); rec.status = f.r.status; rec.finalUrl = f.off || f.finalUrl; await f.r.arrayBuffer() } catch (e) { rec.problems.push(['load', `request failed: ${e.message}`]) }
      return rec
    }
    const page = await context.newPage()
    page.setDefaultTimeout(timeout)
    page.on('console', m => {
      if (m.type() !== 'error' || /^Failed to load resource/.test(m.text())) return
      rec.problems.push(['console', trunc(m.text(), 200)])
    })
    page.on('pageerror', e => rec.problems.push(['console', `uncaught: ${trunc(String(e.message || e), 200)}`]))
    page.on('requestfailed', r => {
      const why = r.failure()?.errorText || 'failed'
      if (/ABORTED|BLOCKEDBYCLIENT/i.test(why)) return
      rec.problems.push(['asset', `${r.url()} failed (${why})`])
    })
    // Nothing may leave the origin: a request to another origin is aborted, never sent. A
    // navigation of the page itself or anything reached through a redirect is an error; a plain
    // third-party subresource is a warning. Chromium follows redirects inside its network stack
    // without asking the route again, so a same-origin request is fetched here without following
    // redirects and its Location is checked before the browser is allowed to follow it.
    const offsite = (req, href) => {
      const viaRedirect = !!req.redirectedFrom()
      if (viaRedirect || (req.isNavigationRequest() && req.frame() === page.mainFrame())) rec.problems.push(['redirect', `off-site request to ${href} blocked${viaRedirect ? ' (reached through a redirect)' : ''}`])
      else rec.problems.push(['external-request', `request to ${href} blocked: the check never contacts other origins`, 'warning'])
    }
    await page.route('**/*', async route => {
      const req = route.request()
      let u
      try { u = new URL(req.url()) } catch { return route.continue() }
      if (!/^https?:$/.test(u.protocol)) return route.continue()
      if (u.origin !== origin) { offsite(req, u.href); return route.abort('blockedbyclient') }
      let resp
      try { resp = await route.fetch({ maxRedirects: 0, timeout }) } catch { return route.continue() }
      const loc = resp.status() >= 300 && resp.status() < 400 ? resp.headers().location : null
      if (loc != null) {
        let next = null
        try { next = new URL(loc, u) } catch { /* treated as off-site below */ }
        if (!next || !/^https?:$/.test(next.protocol) || next.origin !== origin) {
          rec.problems.push(['redirect', `${u.href} redirects off-site to ${next ? next.href : loc}; the request was blocked`])
          return route.abort('blockedbyclient')
        }
      }
      return route.fulfill({ response: resp })
    })
    page.on('response', r => {
      if (r.status() >= 400 && r.request().resourceType() !== 'document') rec.problems.push(['asset', `${r.url()} answered ${r.status()}`])
    })
    try {
      const resp = await page.goto(url, { waitUntil: 'load', timeout })
      rec.status = resp ? resp.status() : 0
      rec.finalUrl = page.url()
      rec.html = /html/i.test((resp && (await resp.headerValue('content-type'))) || '')
      if (rec.html) {
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
        const data = await page.evaluate(() => {
          const grp = el => (el.closest('nav[aria-label="Main"], header nav') ? 'nav' : el.closest('nav') ? 'subnav' : el.closest('footer') ? 'footer' : el.closest('header') ? 'header' : 'body')
          const links = [...document.querySelectorAll('a[href], area[href], button[href], [role="link"][href], [data-href]')].map(el => ({
            href: el.getAttribute('href') ?? el.getAttribute('data-href'),
            text: (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim(),
            group: grp(el),
          }))
          const ids = [...document.querySelectorAll('[id]')].map(e => e.id)
            .concat([...document.querySelectorAll('a[name]')].map(e => e.getAttribute('name')))
            .concat([...document.querySelectorAll('[data-cat]')].map(e => `\0cat:${e.getAttribute('data-cat')}`))
          return { links, ids, hasNav: !!document.querySelector('nav'), baseURI: document.baseURI }
        })
        rec.ids = new Set(data.ids)
        rec.links = data.links
        rec.hasNav = data.hasNav
        rec.baseURI = data.baseURI
      }
    } catch (e) {
      rec.problems.push(['load', `could not load: ${String(e.message).split('\n')[0]}`])
    } finally {
      await page.close()
    }
    return rec
  }

  // One fetch per asset for the whole run; text is kept for scripts and stylesheets only.
  const assetCache = new Map()
  function getAsset(u) {
    if (!assetCache.has(u)) assetCache.set(u, (async () => {
      try {
        const s = await fetchRec(u)
        if (s.off) return { error: `redirects off-site to ${s.off}` }
        if (s.r.status >= 400) { await s.r.arrayBuffer(); return { error: `answered ${s.r.status}` } }
        if (s.r.status >= 300) { await s.r.arrayBuffer(); return { error: `answered ${s.r.status} without a usable Location` } }
        const text = /javascript|css/i.test(s.type) ? await s.r.text() : (await s.r.arrayBuffer(), '')
        return { type: s.type, text }
      } catch (e) { return { error: `failed (${e.message})` } }
    })())
    return assetCache.get(u)
  }

  // Static visit: HTML parsed with regular expressions, plus the href literals of its scripts.
  async function visitStatic(url) {
    const rec = { url, status: 0, html: false, ids: new Set(), links: [], nav: null, footer: null, problems: [], scriptText: '' }
    let f
    try { f = await fetchRec(url) } catch (e) { rec.problems.push(['load', `request failed: ${e.message}`]); return rec }
    rec.status = f.r.status
    rec.finalUrl = f.off || f.finalUrl
    if (f.off) return rec
    if (!f.html) { await f.r.arrayBuffer(); return rec }
    rec.html = true
    const html = await f.r.text()
    const { links, hasNav, hasFooter } = staticLinks(html)
    rec.hasFooter = hasFooter
    rec.links = links
    rec.hasNav = hasNav
    rec.ids = staticIds(html)
    // Same-origin assets must exist: scripts, stylesheets, icons, images (src and srcset),
    // media, and the url(...) references of CSS. Scripts also declare routes.
    const queue = [], queued = new Set()
    const want = (ref, from, kind) => {
      if (!ref || /^\s*(data|blob|javascript):/i.test(ref)) return
      const c = classify(ref.trim(), from)
      if (!c.url || queued.has(c.url)) return
      queued.add(c.url)
      queue.push({ url: c.url, kind })
    }
    const srcset = v => (v || '').split(',').map(x => x.trim().split(/\s+/)[0]).filter(Boolean)
    for (const m of html.matchAll(/<(script|link|img|source|video|audio|input|embed|track)\b[^>]*>/gi)) {
      const tag = m[1].toLowerCase(), a = attrs(m[0])
      if (tag === 'link') { if (/stylesheet|modulepreload|icon|preload|manifest/i.test(a.rel || '')) want(a.href, url, /stylesheet/i.test(a.rel) ? 'css' : /modulepreload/i.test(a.rel) ? 'script' : 'other'); continue }
      if (tag === 'input' && !/image/i.test(a.type || '')) continue
      want(a.src, url, tag === 'script' ? 'script' : 'other')
      for (const r of srcset(a.srcset)) want(r, url, 'other')
      if (tag === 'video') want(a.poster, url, 'other')
    }
    const css = (text, from) => {
      const t = text.replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of t.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi)) want(decodeEntities(m[1] ?? m[2] ?? m[3] ?? ''), from, 'other')
      for (const m of t.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) want(m[1] ?? m[2], from, 'css')
    }
    for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) css(m[1], url)
    for (const m of html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) css(decodeEntities(m[1] ?? m[2]), url)
    for (let i = 0; i < queue.length; i++) {
      const { url: au, kind } = queue[i]
      const s = await getAsset(au)
      if (s.error) { rec.problems.push(['asset', `${au} ${s.error}`]); continue }
      if (kind === 'script' && /javascript/i.test(s.type)) rec.scriptText += s.text + '\n'
      if (/css/i.test(s.type)) css(s.text, au)
    }
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) rec.scriptText += m[1] + '\n'
    const have = new Set(rec.links.map(l => l.href))
    for (const m of rec.scriptText.matchAll(/\bhref\s*[:=]\s*(["'`])(\/[^"'`$\\\s]*)\1/g)) {
      if (have.has(m[2])) continue
      have.add(m[2])
      rec.links.push({ href: m[2], text: '(declared in script)', group: 'script', declared: true })
    }
    return rec
  }

  const visit = usedMode === 'browser' ? visitBrowser : visitStatic

  async function crawl(seeds) {
    const queue = [...seeds]
    const seen = new Set([...seeds, ...pages.keys()])
    while (queue.length) {
      if (pages.size >= maxPages) { add('error', 'page-limit', '', `stopped after ${maxPages} pages with ${queue.length} still queued: raise --max-pages or fix a link loop`); break }
      const url = queue.shift()
      log(`visit ${url}`)
      const rec = await visit(url)
      pages.set(url, rec)
      const fresh = []
      for (const l of rec.links) {
        const c = classify(l.href, rec.baseURI || rec.finalUrl || url)
        l.target = c
        if (c.skip) continue
        if (c.external) { if (!external.has(c.external)) external.set(c.external, new Set()); external.get(c.external).add(url); continue }
        if (!sources.has(c.url)) sources.set(c.url, [])
        sources.get(c.url).push({ from: url, text: l.text, declared: l.declared })
        if (!seen.has(c.url)) { seen.add(c.url); fresh.push(c.url) }
      }
      queue.push(...fresh.sort())
    }
  }

  try {
    await crawl([`${origin}/`])
    const reachable = new Set(pages.keys())

    // sitemap.xml
    const sitemapUrl = `${origin}/sitemap.xml`
    let locs = []
    try {
      const f = await fetchRec(sitemapUrl)
      if (f.off) add('error', 'redirect', '/sitemap.xml', `redirects off-site to ${f.off}`)
      else if (f.r.status !== 200) add('error', 'sitemap', '/sitemap.xml', `answered ${f.r.status}`)
      else {
        const xml = await f.r.text()
        locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => decodeEntities(m[1]))
        if (!locs.length) add('error', 'sitemap', '/sitemap.xml', 'lists no URLs')
      }
    } catch (e) { add('error', 'sitemap', '/sitemap.xml', `request failed: ${e.message}`) }
    // The sitemap names the public domain; a preview or fixture serves the same paths.
    const sitemapUrls = [...new Set(locs.map(l => { try { const u = new URL(l); return `${origin}${u.pathname}${u.search}` } catch { return null } }).filter(Boolean))].sort()
    const orphan = sitemapUrls.filter(u => !reachable.has(u))
    for (const u of orphan) add('warning', 'sitemap-orphan', new URL(u).pathname, 'listed in sitemap.xml but not linked from any crawled page')
    for (const u of sitemapUrls) if (!sources.has(u)) sources.set(u, [])
    await crawl(orphan)
    for (const u of sitemapUrls) {
      const rec = pages.get(u)
      if (rec && rec.status !== 200) add('error', 'sitemap', new URL(u).pathname, `listed in sitemap.xml but answered ${rec.status}`)
    }

    // Per-page results
    for (const [url, rec] of pages) {
      const path = new URL(url).pathname + new URL(url).search
      if (rec.status !== 200) {
        const from = (sources.get(url) || []).filter(s => s.from !== url)
        const declaredOnly = from.length > 0 && from.every(s => s.declared)
        if (!sitemapUrls.includes(url)) {
          const where = from.slice(0, 5).map(s => `${new URL(s.from).pathname}${s.text ? ` [${trunc(s.text, 30)}]` : ''}`).join(', ')
          add(declaredOnly && !strict ? 'warning' : 'error', 'broken-link', path, `answered ${rec.status || 'no response'}${from.length ? `; linked from ${where}${from.length > 5 ? ` and ${from.length - 5} more` : ''}` : ''}${declaredOnly ? ' (declared in a script, not seen in the DOM)' : ''}`)
        }
      }
      if (rec.finalUrl && new URL(rec.finalUrl).origin !== origin) add('error', 'redirect', path, `redirects off-site to ${rec.finalUrl}`)
      for (const [kind, detail, severity = 'error'] of rec.problems) add(severity, kind, path, detail)
    }

    // Fragments
    for (const [url, rec] of pages) {
      if (rec.status !== 200) continue
      const seenFrag = new Set()
      for (const l of rec.links) {
        const c = l.target
        if (!c || !c.url || !c.hash) continue
        const frag = safeDecode(c.hash)
        if (frag === '' || frag.toLowerCase() === 'top') continue
        const dest = pages.get(c.url)
        if (!dest || dest.status !== 200 || !dest.html) continue
        const id = `${c.url}#${frag}`
        if (seenFrag.has(id)) continue
        seenFrag.add(id)
        if (dest.ids.has(frag) || dest.ids.has(`\0cat:${frag}`)) continue
        // Static mode cannot see ids a script draws: accept the literal and say it is unverified.
        if (usedMode === 'static' && dest.scriptText && new RegExp(`["'\`]${frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'\`]`).test(dest.scriptText)) {
          add('warning', 'fragment-unverified', new URL(url).pathname, `${new URL(c.url).pathname}#${frag} appears only in the page's scripts (static check)`)
          continue
        }
        add('error', 'fragment', new URL(url).pathname, `link to ${new URL(c.url).pathname}#${frag} [${trunc(l.text, 30)}]: no element with that id on the page`)
      }
    }

    // Shared menu: every page must offer the entries that the other pages offer.
    for (const [group, severity] of [['nav', 'error'], ['footer', 'warning']]) {
      const sets = []
      for (const [url, rec] of pages) {
        if (rec.status !== 200 || !rec.html) continue
        if (usedMode === 'static' && (group === 'nav' ? !rec.hasNav : !rec.hasFooter)) continue
        const set = new Set()
        for (const l of rec.links) {
          if (l.group !== group || !l.target || l.target.skip) continue
          if (l.target.external) set.add(l.target.external)
          else set.add(new URL(l.target.url).pathname + (l.target.hash ? `#${l.target.hash}` : ''))
        }
        sets.push([url, set])
      }
      if (sets.length < 2) continue
      const all = new Set(sets.flatMap(([, s]) => [...s]))
      // A link to the page itself is dropped from the comparison only when absent elsewhere.
      for (const [url, set] of sets) {
        const missing = [...all].filter(p => !set.has(p)).sort()
        if (missing.length) add(severity, 'menu', new URL(url).pathname + new URL(url).search, `${group} lacks ${missing.join(', ')} that other pages have${set.size === 0 ? ' (no links in the group at all)' : ''}`)
      }
    }
    if (usedMode === 'static') {
      const without = [...pages.values()].filter(r => r.html && r.status === 200 && !r.hasNav).length
      if (without) add('warning', 'menu-static', '', `${without} page(s) draw their menu with JavaScript: not compared in the static check`)
    }
  } finally {
    await context?.close()
    await browser?.close()
  }

  const order = { error: 0, warning: 1 }
  issues.sort((a, b) => order[a.severity] - order[b.severity] || a.kind.localeCompare(b.kind) || a.page.localeCompare(b.page) || a.detail.localeCompare(b.detail))
  return {
    mode: usedMode, base: origin,
    pages: [...pages.values()].map(r => ({ url: new URL(r.url).pathname + new URL(r.url).search, status: r.status })),
    issues,
    errors: issues.filter(i => i.severity === 'error'),
    warnings: issues.filter(i => i.severity === 'warning'),
    external: [...external].map(([url, from]) => ({ url, from: [...from].map(f => new URL(f).pathname) })).sort((a, b) => a.url.localeCompare(b.url)),
  }
}

// ---- command line --------------------------------------------------------------------

function parseArgs(argv) {
  const o = { mode: 'auto', maxPages: 120, timeout: 15000, list: false, json: false, dist: null, base: null, browser: null, strict: false }
  const need = (i, n) => { if (i + 1 >= argv.length) throw new Error(`${n} needs a value`); return argv[i + 1] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dist') o.dist = need(i++, a)
    else if (a === '--mode') o.mode = need(i++, a)
    else if (a === '--max-pages') o.maxPages = Number(need(i++, a))
    else if (a === '--timeout') o.timeout = Number(need(i++, a))
    else if (a === '--browser') o.browser = need(i++, a)
    else if (a === '--list-external') o.list = true
    else if (a === '--json') o.json = true
    else if (a === '--strict') o.strict = true
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`)
    else if (!o.base) o.base = a
    else throw new Error(`unexpected argument ${a}`)
  }
  if (!['auto', 'browser', 'static'].includes(o.mode)) throw new Error('--mode must be auto, browser or static')
  if (!(o.maxPages > 0) || !(o.timeout > 0)) throw new Error('--max-pages and --timeout must be positive numbers')
  if (!o.base === !o.dist) throw new Error('give either a base URL or --dist <dir>')
  if (o.base && !/^https?:\/\//.test(o.base)) throw new Error('the base URL must start with http:// or https://')
  return o
}

async function main() {
  let o
  try { o = parseArgs(process.argv.slice(2)) } catch (e) {
    console.error(`check-links: ${e.message}\nusage: check-links.mjs <baseURL> | --dist <dir> [--mode auto|browser|static] [--strict] [--max-pages N] [--timeout MS] [--browser PATH] [--list-external] [--json]`)
    return 2
  }
  let server = null
  try {
    if (o.dist) {
      if (!existsSync(join(o.dist, 'index.html'))) { console.error(`check-links: ${o.dist}/index.html not found: build first`); return 2 }
      server = await serveDir(o.dist)
      o.base = server.url
    }
    const r = await checkSite({ base: o.base, mode: o.mode, strict: o.strict, maxPages: o.maxPages, timeout: o.timeout, browserPath: o.browser })
    if (o.json) console.log(JSON.stringify(r, null, 2))
    else {
      const label = o.dist ? `dist ${o.dist}` : r.base
      console.log(`check-links: ${label} (${r.mode} mode): ${r.pages.length} pages checked, ${r.errors.length} error(s), ${r.warnings.length} warning(s)`)
      for (const i of r.issues) console.log(`${i.severity.toUpperCase()} ${i.kind}${i.page ? ` ${i.page}` : ''}: ${i.detail}`)
      if (o.list) for (const x of r.external) console.log(`EXTERNAL ${x.url} (from ${x.from.join(', ')})`)
    }
    return r.errors.length ? 1 : 0
  } catch (e) {
    console.error(`check-links: ${e.message}`)
    return 2
  } finally {
    await server?.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main()
