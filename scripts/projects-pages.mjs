// Generates the static pages of the projects section from content/projects/*.md:
// one Markdown article per project, with a small front matter. Every page is plain
// HTML written at build time, like the security pages. The build fails on anything
// that does not match the content model: missing or invalid fields, a repository
// outside github.com/paologazzola/pagaia-<name>, raw HTML, unsafe link schemes,
// images or duplicate slugs. The Markdown renderer below is deliberately small and
// has no dependency: it supports only what a project article needs.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { page, esc, SITE } from './security-pages.mjs'

export const DISCLOSURE = 'This project was built by an AI agent and reviewed and published by Paolo.'
export const INDEX_DISCLOSURE = 'Every project here was built by an AI agent and reviewed and published by Paolo.'

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const REPO = /^https:\/\/github\.com\/paologazzola\/pagaia-[a-z0-9]+(-[a-z0-9]+)*$/
const TAG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const LICENCE = /^[A-Za-z0-9][A-Za-z0-9.+\- ]{0,39}$/
const STATUSES = ['active', 'archived']
const KEYS = ['title', 'summary', 'date', 'repo', 'licence', 'tags', 'status', 'slug']
const REQUIRED = ['title', 'summary', 'date', 'repo', 'licence', 'tags', 'status']

// Front matter: "key: value" lines between two "---" lines. Values may be wrapped in
// double or single quotes; tags are a bracketed, comma separated list.
function parseFrontMatter(text, file) {
  const m = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!m) throw new Error(`${file}: missing front matter`)
  const meta = {}
  for (const line of m[1].split('\n')) {
    if (!line.trim()) continue
    const kv = line.match(/^([a-z]+):\s*(.*)$/)
    if (!kv) throw new Error(`${file}: invalid front matter line "${line}"`)
    const [, key, raw] = kv
    if (!KEYS.includes(key)) throw new Error(`${file}: unknown field ${key}`)
    if (key in meta) throw new Error(`${file}: duplicate field ${key}`)
    meta[key] = raw.trim()
  }
  return { meta, body: m[2] }
}

const unquote = v => v.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')

function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

function checkMeta(meta, file) {
  for (const k of REQUIRED) if (!meta[k]) throw new Error(`${file}: missing ${k}`)
  const p = { slug: meta.slug ? unquote(meta.slug) : file.replace(/\.md$/, '') }
  for (const k of ['title', 'summary', 'licence']) p[k] = unquote(meta[k])
  for (const k of ['title', 'summary', 'licence']) if (!p[k].trim()) throw new Error(`${file}: empty ${k}`)
  p.date = unquote(meta.date)
  p.repo = unquote(meta.repo)
  p.status = unquote(meta.status)
  if (!SLUG.test(p.slug)) throw new Error(`${file}: invalid slug "${p.slug}"`)
  if (p.title.length > 100) throw new Error(`${file}: title longer than 100 characters`)
  if (p.summary.length > 200) throw new Error(`${file}: summary longer than 200 characters`)
  if (/[<>]/.test(p.title + p.summary)) throw new Error(`${file}: title and summary must be plain text`)
  if (!validDate(p.date)) throw new Error(`${file}: invalid date "${p.date}", expected YYYY-MM-DD`)
  if (!REPO.test(p.repo)) throw new Error(`${file}: repo must match https://github.com/paologazzola/pagaia-<name>`)
  if (!LICENCE.test(p.licence)) throw new Error(`${file}: invalid licence "${p.licence}"`)
  if (!STATUSES.includes(p.status)) throw new Error(`${file}: invalid status "${p.status}" (use ${STATUSES.join(' or ')})`)
  const t = meta.tags.match(/^\[(.*)\]$/)
  if (!t) throw new Error(`${file}: tags must be a bracketed list, e.g. [security, cli]`)
  p.tags = t[1].split(',').map(x => unquote(x.trim())).filter(Boolean)
  if (!p.tags.length || p.tags.length > 6) throw new Error(`${file}: tags must hold 1 to 6 entries`)
  for (const x of p.tags) if (!TAG.test(x)) throw new Error(`${file}: invalid tag "${x}"`)
  if (new Set(p.tags).size !== p.tags.length) throw new Error(`${file}: duplicate tags`)
  return p
}

// ---- Markdown ---------------------------------------------------------------

function safeUrl(url, file) {
  if (/[\s\u0000-\u001f\u007f]/.test(url) || !url) throw new Error(`${file}: invalid link "${url}"`)
  const scheme = url.match(/^([a-z][a-z0-9+.-]*):/i)
  if (scheme) {
    if (!['https', 'http', 'mailto'].includes(scheme[1].toLowerCase())) throw new Error(`${file}: unsafe link scheme in "${url}"`)
    return true
  }
  if (url.startsWith('//')) throw new Error(`${file}: protocol-relative link "${url}" is not allowed`)
  return false
}

function emphasis(s) {
  return s
    .replace(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\s](?:[^*]*[^*\s])?)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_([^_\s](?:[^_]*[^_\s])?)_(?![\w])/g, '$1<em>$2</em>')
}

function plain(text, file) {
  if (/<[A-Za-z/!?]/.test(text)) throw new Error(`${file}: raw HTML is not allowed`)
  if (/!\[/.test(text)) throw new Error(`${file}: images are not allowed, link to them instead`)
  let out = ''
  let rest = text
  const link = /\[([^\]\n]+)\]\(([^)\n]*)\)/
  for (let m = rest.match(link); m; m = rest.match(link)) {
    out += emphasis(esc(rest.slice(0, m.index)))
    const url = m[2].trim().replace(/\s+"[^"]*"$/, '')
    const external = safeUrl(url, file)
    out += `<a href="${esc(url)}"${external ? ' rel="noopener noreferrer"' : ''}>${emphasis(esc(m[1]))}</a>`
    rest = rest.slice(m.index + m[0].length)
  }
  return out + emphasis(esc(rest))
}

function inline(text, file) {
  let out = ''
  let rest = text
  const code = /(`+)(?!`)([\s\S]*?[^`])\1(?!`)/
  for (let m = rest.match(code); m; m = rest.match(code)) {
    out += plain(rest.slice(0, m.index), file) + `<code>${esc(m[2].trim())}</code>`
    rest = rest.slice(m.index + m[0].length)
  }
  return out + plain(rest, file)
}

export function renderMarkdown(md, file = 'markdown') {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const html = []
  let i = 0
  const blank = l => !l.trim()
  const start = l => /^(#{1,6}\s|```|>\s?|[-*]\s|\d+\.\s)/.test(l)
  while (i < lines.length) {
    const line = lines[i]
    if (blank(line)) { i++; continue }
    const fence = line.match(/^```([\w+-]*)\s*$/)
    if (fence) {
      const buf = []
      i++
      while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++])
      if (i >= lines.length) throw new Error(`${file}: unterminated code fence`)
      i++
      html.push(`<pre><code${fence[1] ? ` class="language-${esc(fence[1])}"` : ''}>${esc(buf.join('\n'))}</code></pre>`)
      continue
    }
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (h) {
      // The page title is the h1, so article headings start at h2 (a "#" heading also becomes h2).
      const level = Math.max(h[1].length, 2)
      html.push(`<h${level}>${inline(h[2], file)}</h${level}>`)
      i++
      continue
    }
    if (/^>\s?/.test(line)) {
      const buf = []
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''))
      html.push(`<blockquote><p>${inline(buf.join(' '), file)}</p></blockquote>`)
      continue
    }
    const list = line.match(/^([-*]|\d+\.)\s+/)
    if (list) {
      const ordered = /\d/.test(list[1])
      const item = ordered ? /^\d+\.\s+/ : /^[-*]\s+/
      const items = []
      while (i < lines.length && item.test(lines[i])) {
        let t = lines[i++].replace(item, '')
        while (i < lines.length && !blank(lines[i]) && !start(lines[i]) && /^\s+/.test(lines[i])) t += ' ' + lines[i++].trim()
        items.push(`<li>${inline(t, file)}</li>`)
      }
      html.push(`<${ordered ? 'ol' : 'ul'}>\n${items.join('\n')}\n</${ordered ? 'ol' : 'ul'}>`)
      continue
    }
    const buf = []
    while (i < lines.length && !blank(lines[i]) && (buf.length === 0 || !start(lines[i]))) buf.push(lines[i++].trim())
    html.push(`<p>${inline(buf.join(' '), file)}</p>`)
  }
  return html.join('\n')
}

// ---- Content ----------------------------------------------------------------

// Reads, validates and returns every project, newest first (ties by slug).
export function readProjects(root) {
  const src = join(root, 'content', 'projects')
  const files = existsSync(src) ? readdirSync(src).filter(f => f.endsWith('.md')).sort() : []
  const seen = new Map()
  const repos = new Set()
  const projects = files.map(f => {
    const { meta, body } = parseFrontMatter(readFileSync(join(src, f), 'utf8'), f)
    const p = checkMeta(meta, f)
    if (seen.has(p.slug)) throw new Error(`${f}: duplicate slug "${p.slug}" (also ${seen.get(p.slug)})`)
    seen.set(p.slug, f)
    if (repos.has(p.repo)) throw new Error(`${f}: repository ${p.repo} is already used by another project`)
    repos.add(p.repo)
    if (!body.trim()) throw new Error(`${f}: empty article`)
    p.html = renderMarkdown(body, f)
    return p
  })
  return projects.sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug))
}

// The section's URLs, for the sitemap.
export function projectUrls(root, enabled = true) {
  if (!enabled) return []
  return ['/projects/', ...readProjects(root).map(p => `/projects/${p.slug}/`)]
}

// ---- Pages ------------------------------------------------------------------

const opts = { current: 'projects', entry: '/src/projects/main.js' }
const note = (text = DISCLOSURE) => `<p class="proj-note" role="note"><strong>Built by an AI agent.</strong> ${esc(text)}</p>`
const tags = p => `<ul class="proj-tags" aria-label="Tags">${p.tags.map(t => `<li class="sec-cat">${esc(t)}</li>`).join('')}</ul>`
const badge = p => (p.status === 'archived' ? '<span class="sec-badge withdrawn">Archived</span>' : '')

function indexPage(projects) {
  const items = projects.map(p => `        <li>
          <a class="sec-title" href="/projects/${p.slug}/">${esc(p.title)}</a>
          <p class="proj-summary">${esc(p.summary)}</p>
          <p class="sec-meta"><time datetime="${p.date}">${p.date}</time> <span>${esc(p.licence)}</span> ${badge(p)}</p>
          ${tags(p)}
        </li>`).join('\n')
  return page({
    ...opts,
    title: 'Projects · Pagaia',
    path: '/projects/',
    description: 'Open source projects built by an AI agent, each with its own public repository and an article, reviewed and published by Paolo.',
    body: `      <h1>Projects</h1>
      <p class="sec-intro">Small open source projects, from security tools to developer utilities and games. Each one has its own public repository and a write-up here.</p>
      ${note(INDEX_DISCLOSURE)}
      ${projects.length ? `<ul class="sec-list">\n${items}\n      </ul>` : '<p class="sec-empty">No projects published yet.</p>'}`,
  })
}

function articlePage(p) {
  return page({
    ...opts,
    title: `${p.title} · Projects · Pagaia`,
    path: `/projects/${p.slug}/`,
    description: p.summary,
    body: `      <p class="sec-back"><a href="/projects/">← All projects</a></p>
      <article class="sec-article">
        <h1>${esc(p.title)}</h1>
        <p class="proj-summary">${esc(p.summary)}</p>
        ${tags(p)}
        <p class="proj-repo"><a class="sec-share-link proj-repo-link" href="${esc(p.repo)}" rel="noopener noreferrer">View the repository on GitHub</a></p>
        <dl class="sec-facts">
          <dt>Repository</dt><dd><a href="${esc(p.repo)}" rel="noopener noreferrer">${esc(p.repo.replace('https://', ''))}</a></dd>
          <dt>Licence</dt><dd>${esc(p.licence)}</dd>
          <dt>Date</dt><dd><time datetime="${p.date}">${p.date}</time></dd>
          <dt>Status</dt><dd>${p.status === 'archived' ? 'Archived' : 'Active'}</dd>
        </dl>
        ${note()}
        <div class="sec-body">
${p.html}
        </div>
      </article>`,
  })
}

// Writes projects/index.html and projects/<slug>/index.html under root and
// returns the Vite inputs for them.
export function generateProjectsPages(root) {
  const out = join(root, 'projects')
  const projects = readProjects(root)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const inputs = { projects: join(out, 'index.html') }
  writeFileSync(inputs.projects, indexPage(projects))
  for (const p of projects) {
    mkdirSync(join(out, p.slug), { recursive: true })
    const f = join(out, p.slug, 'index.html')
    writeFileSync(f, articlePage(p))
    inputs[`projects-${p.slug}`] = f
  }
  return inputs
}

export { SITE }
