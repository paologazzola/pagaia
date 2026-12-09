// Tests for scripts/check-links.mjs on a small fixture site, without network: the
// fixture is served from 127.0.0.1. The static fallback always runs; the browser
// checks run only when a Chromium is installed (see findBrowser) and are skipped otherwise.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { checkSite, findBrowser, serveDir } from '../scripts/check-links.mjs'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'links-site')
const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'check-links.mjs')

async function run(mode, extra = {}) {
  const server = await serveDir(FIXTURE)
  try { return await checkSite({ base: server.url, mode, timeout: 10000, ...extra }) } finally { await server.close() }
}
const has = (r, kind, page, text) => r.issues.some(i => i.kind === kind && (page == null || i.page === page) && (text == null || i.detail.includes(text)))

test('static fallback finds the broken link, the missing fragment and the asset', async () => {
  const r = await run('static')
  assert.equal(r.mode, 'static')
  assert.ok(has(r, 'broken-link', '/missing/', '404'))
  assert.ok(has(r, 'fragment', '/', '/about/#nope'))
  assert.ok(!r.issues.some(i => i.detail.includes('#real')))
  assert.ok(has(r, 'asset', '/noisy/', '/nope.js answered 404'))
})

test('static fallback follows a link that a script declares and reads the sitemap', async () => {
  const r = await run('static')
  assert.ok(r.pages.some(p => p.url === '/js-page/' && p.status === 200))
  assert.ok(!has(r, 'sitemap-orphan', '/js-page/'))
  assert.ok(has(r, 'sitemap-orphan', '/orphan/'))
  assert.ok(r.issues.filter(i => i.kind === 'sitemap-orphan').every(i => i.severity === 'warning'))
  assert.ok(r.external.some(e => e.url === 'https://example.invalid/'))
})

test('command line exits 1 on errors and 2 on bad usage', () => {
  const bad = spawnSync(process.execPath, [SCRIPT, '--dist', FIXTURE, '--mode', 'static'], { encoding: 'utf8' })
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /ERROR broken-link \/missing\//)
  const usage = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
  assert.equal(usage.status, 2)
})

test('browser mode sees the script-drawn menu, the menu mismatch and the console error', { skip: findBrowser() ? false : 'no Chromium installed' }, async () => {
  const r = await run('browser')
  assert.equal(r.mode, 'browser')
  assert.ok(r.pages.some(p => p.url === '/js-page/' && p.status === 200), 'the link drawn by the script is followed')
  assert.ok(has(r, 'menu', '/about/', '/js-page/'), 'a page without the script-drawn entry is reported')
  assert.ok(has(r, 'broken-link', '/missing/', '404'))
  assert.ok(has(r, 'fragment', '/', '/about/#nope'))
  assert.ok(has(r, 'console', '/noisy/', 'fixture console error'))
  assert.ok(has(r, 'asset', '/noisy/', '/nope.js'))
  assert.ok(has(r, 'sitemap-orphan', '/orphan/'))
  assert.ok(!has(r, 'sitemap-orphan', '/js-page/'))
})

const browserSkip = findBrowser() ? false : 'no Chromium installed'

test('static fallback checks images, srcset candidates and CSS fonts', async () => {
  const r = await run('static')
  assert.ok(has(r, 'asset', '/assets/', '/assets/gone.png answered 404'))
  assert.ok(has(r, 'asset', '/assets/', '/assets/gone@2x.png answered 404'), 'srcset candidate')
  assert.ok(has(r, 'asset', '/assets/', '/assets/fonts/gone.woff2 answered 404'), 'font in CSS')
  assert.ok(!r.issues.some(i => i.detail.includes('ok.svg')), 'present image and CSS background are fine')
})

test('a route declared only in a script is a warning in static mode and an error under --strict', async () => {
  const lax = await run('static')
  assert.ok(lax.issues.some(i => i.kind === 'broken-link' && i.page === '/js-gone/' && i.severity === 'warning'))
  const strict = await run('static', { strict: true })
  assert.ok(strict.issues.some(i => i.kind === 'broken-link' && i.page === '/js-gone/' && i.severity === 'error'))
  const cli = spawnSync(process.execPath, [SCRIPT, '--dist', FIXTURE, '--mode', 'static', '--strict'], { encoding: 'utf8' })
  assert.match(cli.stdout, /ERROR broken-link \/js-gone\//)
})

test('browser mode reports the broken route and the missing assets', { skip: browserSkip }, async () => {
  const r = await run('browser')
  assert.ok(r.issues.some(i => i.kind === 'broken-link' && i.page === '/js-gone/' && i.severity === 'error'))
  assert.ok(has(r, 'asset', '/assets/', '/assets/gone.png'))
  assert.ok(has(r, 'asset', '/assets/', '/assets/fonts/gone.woff2'))
})

// Two local servers: the site, whose /out and /pic redirect to the other server, which counts
// every request it receives. Nothing may reach it.
async function withTwoServers(fn) {
  let hits = 0
  const other = createServer((req, res) => { hits++; res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>other</title>') })
  await new Promise(ok => other.listen(0, '127.0.0.1', ok))
  const otherUrl = `http://127.0.0.1:${other.address().port}`
  const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title></head><body><main id="main"><a href="/out">Out</a> <img src="/pic.png" alt=""></main></body></html>'
  const site = createServer((req, res) => {
    if (req.url === '/out' || req.url === '/pic.png') res.writeHead(302, { location: `${otherUrl}/hit` }).end()
    else if (req.url === '/sitemap.xml') res.writeHead(200, { 'content-type': 'application/xml' }).end('<urlset><url><loc>http://x.test/</loc></url></urlset>')
    else if (req.url === '/') res.writeHead(200, { 'content-type': 'text/html' }).end(page)
    else res.writeHead(404).end('no')
  })
  await new Promise(ok => site.listen(0, '127.0.0.1', ok))
  try { return await fn(`http://127.0.0.1:${site.address().port}`, () => hits) } finally {
    site.closeAllConnections?.(); other.closeAllConnections?.()
    await Promise.all([new Promise(d => site.close(d)), new Promise(d => other.close(d))])
  }
}

for (const mode of ['static', 'browser']) {
  test(`${mode} mode reports an off-site redirect and never contacts the other origin`, { skip: mode === 'browser' ? browserSkip : false }, async () => {
    await withTwoServers(async (base, hits) => {
      const r = await checkSite({ base, mode, timeout: 10000 })
      assert.ok(r.issues.some(i => i.kind === 'redirect' && i.severity === 'error' && i.page === '/out' && i.detail.includes('/hit')), JSON.stringify(r.issues))
      assert.equal(hits(), 0, 'the second server received a request')
    })
  })
}
