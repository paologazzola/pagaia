// Tests for the generated projects pages: rendering, ordering, sitemap entries,
// the hidden flag and every build-time validation failure.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateProjectsPages, projectUrls, readProjects, renderMarkdown, DISCLOSURE, INDEX_DISCLOSURE } from '../scripts/projects-pages.mjs'
import { header, footer } from '../scripts/security-pages.mjs'

const FIX = join(import.meta.dirname, 'fixtures', 'projects')

// Builds a temporary site root whose content/projects holds the given files:
// [name, source file path or literal text].
function site(files) {
  const root = mkdtempSync(join(tmpdir(), 'pagaia-proj-'))
  const dir = join(root, 'content', 'projects')
  mkdirSync(dir, { recursive: true })
  for (const [name, src] of files) {
    if (src.startsWith(FIX)) copyFileSync(src, join(dir, name))
    else writeFileSync(join(dir, name), src)
  }
  return { root, done: () => rmSync(root, { recursive: true, force: true }) }
}

const valid = () => readdirSync(join(FIX, 'valid')).map(f => [f, join(FIX, 'valid', f)])
const read = (root, ...p) => readFileSync(join(root, 'projects', ...p, 'index.html'), 'utf8')

test('renders the index and one page per project', () => {
  const s = site(valid())
  try {
    const inputs = generateProjectsPages(s.root)
    assert.deepEqual(Object.keys(inputs).sort(), ['projects', 'projects-dice-duel', 'projects-json-tidy', 'projects-portscan-lite'])
    const index = read(s.root)
    assert.match(index, /<title>Projects · Pagaia<\/title>/)
    assert.match(index, /<link rel="canonical" href="https:\/\/pagaia\.xyz\/projects\/" \/>/)
    assert.match(index, /<meta property="og:url" content="https:\/\/pagaia\.xyz\/projects\/" \/>/)
    assert.ok(index.includes(INDEX_DISCLOSURE))
    assert.match(index, /href="\/projects\/portscan-lite\/"/)
    assert.match(index, /Archived/)

    const page = read(s.root, 'portscan-lite')
    assert.match(page, /<title>Portscan Lite · Projects · Pagaia<\/title>/)
    assert.match(page, /<link rel="canonical" href="https:\/\/pagaia\.xyz\/projects\/portscan-lite\/" \/>/)
    assert.match(page, /<meta name="description" content="A tiny defensive tool that audits which ports a machine exposes\." \/>/)
    assert.match(page, /<meta property="og:title" content="Portscan Lite · Projects · Pagaia" \/>/)
    assert.ok(page.includes(DISCLOSURE))
    assert.match(page, /<a class="sec-share-link proj-repo-link" href="https:\/\/github\.com\/paologazzola\/pagaia-portscan-lite"/)
    assert.match(page, /<dd>MIT<\/dd>/)
    assert.match(page, /<time datetime="2026-12-20">2026-12-20<\/time>/)
    assert.match(page, /<li class="sec-cat">security<\/li>/)
    assert.match(page, /<strong>your own<\/strong>/)
    assert.match(page, /<h2>Usage<\/h2>/)
    assert.match(page, /<pre><code class="language-sh">portscan-lite --self &lt;host&gt;<\/code><\/pre>/)
    assert.match(page, /<a href="https:\/\/example\.org\/report\?a=1&amp;b=2" rel="noopener noreferrer">report<\/a>/)
    assert.match(page, /<ol>\n<li>Install it\.<\/li>/)
    assert.match(page, /<blockquote>/)
    assert.doesNotMatch(page, /<script>/)

    const archived = read(s.root, 'dice-duel')
    assert.match(archived, /<dd>Archived<\/dd>/)
    assert.match(archived, /<a href="\/manifesto\/">rules<\/a>/)
    assert.match(archived, /<a href="\/">home page<\/a>/)

    const tidy = read(s.root, 'json-tidy')
    assert.match(tidy, /<code>a &lt; b<\/code> and <code>&lt;div&gt;<\/code>/)
  } finally { s.done() }
})

test('lists projects newest first, ties by slug', () => {
  const s = site(valid())
  try {
    assert.deepEqual(readProjects(s.root).map(p => p.slug), ['json-tidy', 'portscan-lite', 'dice-duel'])
    generateProjectsPages(s.root)
    const order = [...read(s.root).matchAll(/href="\/projects\/([a-z-]+)\/"/g)].map(m => m[1])
    assert.deepEqual(order, ['json-tidy', 'portscan-lite', 'dice-duel'])
  } finally { s.done() }
})

test('with no projects the index shows the empty state and the disclosure', () => {
  const s = site([['.gitkeep', '']])
  try {
    const inputs = generateProjectsPages(s.root)
    assert.deepEqual(Object.keys(inputs), ['projects'])
    const index = read(s.root)
    assert.match(index, /No projects published yet\./)
    assert.ok(index.includes(INDEX_DISCLOSURE))
    assert.doesNotMatch(index, /class="sec-list"/)
  } finally { s.done() }
})

test('sitemap entries exist only when the section is enabled', () => {
  const s = site(valid())
  try {
    assert.deepEqual(projectUrls(s.root, true), ['/projects/', '/projects/json-tidy/', '/projects/portscan-lite/', '/projects/dice-duel/'])
    assert.deepEqual(projectUrls(s.root, false), [])
    assert.deepEqual(projectUrls(s.root), projectUrls(s.root, true))
  } finally { s.done() }
})

test('the Projects navigation entry follows VITE_PROJECTS', () => {
  const saved = process.env.VITE_PROJECTS
  try {
    delete process.env.VITE_PROJECTS
    assert.doesNotMatch(header(), /\/projects\//)
    assert.doesNotMatch(footer(), /\/projects\//)
    process.env.VITE_PROJECTS = 'true'
    assert.match(header('projects'), /<a href="\/projects\/" aria-current="page">Projects<\/a>/)
    assert.match(header('security'), /<a href="\/projects\/">Projects<\/a>/)
    assert.match(footer(), /<a href="\/projects\/">Projects<\/a>/)
    process.env.VITE_PROJECTS = 'false'
    assert.doesNotMatch(header(), /\/projects\//)
  } finally {
    if (saved === undefined) delete process.env.VITE_PROJECTS
    else process.env.VITE_PROJECTS = saved
  }
})

test('the shared template honours VITE_SECURITY and VITE_GAME like the React header and footer', () => {
  const saved = { s: process.env.VITE_SECURITY, p: process.env.VITE_PROJECTS, g: process.env.VITE_GAME }
  try {
    process.env.VITE_PROJECTS = 'true'
    delete process.env.VITE_SECURITY
    delete process.env.VITE_GAME
    const h = header('projects'), f = footer()
    assert.doesNotMatch(h, /\/security\//)
    assert.doesNotMatch(f, /\/security\//)
    assert.match(f, /Security · soon/)
    assert.doesNotMatch(f, /<h2>Security<\/h2>/)
    assert.match(h, /<a href="\/projects\/" aria-current="page">Projects<\/a>/)
    assert.doesNotMatch(h, /href="\/game\/"/)
    process.env.VITE_SECURITY = 'true'
    process.env.VITE_GAME = '1'
    assert.match(header('projects'), /<a href="\/security\/">Security<\/a>/)
    assert.match(header('projects'), /href="\/game\/"/)
    assert.match(footer(), /<h2>Security<\/h2>/)
    assert.match(footer(), /<a href="\/security\/#sources">/)
  } finally {
    for (const [k, v] of [['VITE_SECURITY', saved.s], ['VITE_PROJECTS', saved.p], ['VITE_GAME', saved.g]]) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('regenerating removes pages of withdrawn projects', () => {
  const s = site(valid())
  try {
    generateProjectsPages(s.root)
    assert.ok(existsSync(join(s.root, 'projects', 'dice-duel', 'index.html')))
    rmSync(join(s.root, 'content', 'projects', 'dice-duel.md'))
    generateProjectsPages(s.root)
    assert.ok(!existsSync(join(s.root, 'projects', 'dice-duel')))
  } finally { s.done() }
})

const FAILURES = {
  'missing-title': /missing title/,
  'missing-front-matter': /missing front matter/,
  'missing-licence': /missing licence/,
  'bad-date': /invalid date/,
  'bad-date-format': /invalid date/,
  'repo-other-owner': /repo must match/,
  'repo-wrong-name': /repo must match/,
  'repo-http': /repo must match/,
  'repo-extra-path': /repo must match/,
  'bad-status': /invalid status/,
  'bad-tags': /tags must be a bracketed list/,
  'empty-tags': /tags must hold/,
  'unknown-field': /unknown field author/,
  'raw-html': /raw HTML/,
  'raw-html-inline': /raw HTML/,
  image: /images are not allowed/,
  'unsafe-link': /unsafe link scheme/,
  'unsafe-link-data': /unsafe link scheme/,
  'empty-title': /empty title/,
  'blank-summary': /empty summary/,
  'empty-body': /empty article/,
}

for (const [name, re] of Object.entries(FAILURES)) {
  test(`the build fails on ${name}`, () => {
    const s = site([[`${name}.md`, join(FIX, 'invalid', `${name}.md`)]])
    try {
      assert.throws(() => generateProjectsPages(s.root), re)
    } finally { s.done() }
  })
}

test('every invalid fixture has a test', () => {
  const files = readdirSync(join(FIX, 'invalid')).map(f => f.replace(/\.md$/, '')).sort()
  assert.deepEqual(files, Object.keys(FAILURES).sort())
})

test('the build fails on duplicate slugs and repositories', () => {
  const a = readFileSync(join(FIX, 'valid', 'dice-duel.md'), 'utf8')
  const s = site([['one.md', a.replace('title: "Dice Duel"', 'title: One\nslug: same')], ['two.md', a.replace('pagaia-dice-duel', 'pagaia-other').replace('title: "Dice Duel"', 'title: Two\nslug: same')]])
  try {
    assert.throws(() => generateProjectsPages(s.root), /duplicate slug "same"/)
  } finally { s.done() }
  const r = site([['one.md', a], ['two.md', a]])
  try {
    assert.throws(() => readProjects(r.root), /already used|duplicate slug/)
  } finally { r.done() }
  const d = site([['one.md', a], ['two.md', a.replace('title: "Dice Duel"', 'title: Two\nslug: one')]])
  try {
    assert.throws(() => readProjects(d.root), /duplicate slug "one"/)
  } finally { d.done() }
})

test('the build fails on a duplicate front matter field and an invalid slug', () => {
  const a = readFileSync(join(FIX, 'valid', 'dice-duel.md'), 'utf8')
  const s = site([['x.md', a.replace('licence: Apache-2.0', 'licence: MIT\nlicence: MIT')]])
  try { assert.throws(() => readProjects(s.root), /duplicate field licence/) } finally { s.done() }
  const t = site([['Bad_Name.md', a]])
  try { assert.throws(() => readProjects(t.root), /invalid slug/) } finally { t.done() }
})

test('the Markdown renderer escapes text and keeps unknown syntax inert', () => {
  assert.equal(renderMarkdown('a & b "c"'), '<p>a &amp; b &quot;c&quot;</p>')
  assert.equal(renderMarkdown('[x](mailto:a@b.c)'), '<p><a href="mailto:a@b.c" rel="noopener noreferrer">x</a></p>')
  assert.throws(() => renderMarkdown('[x](//evil.example/)'), /protocol-relative/)
  assert.throws(() => renderMarkdown('<!-- hidden -->'), /raw HTML/)
  assert.throws(() => renderMarkdown('```\nopen'), /unterminated/)
  assert.equal(renderMarkdown('`<b>`'), '<p><code>&lt;b&gt;</code></p>')
})
