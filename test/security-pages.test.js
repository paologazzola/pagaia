// Tests for the generated security pages: category labels and filters.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSecurityPages } from '../scripts/security-pages.mjs'

// A copy of a real note, so the test does not depend on what is published.
const SAMPLE = join(import.meta.dirname, 'fixtures', 'security', 'sample-note.json')

test('servers-infra and network notes keep their area, label and filter', () => {
  const root = mkdtempSync(join(tmpdir(), 'pagaia-sec-'))
  try {
    mkdirSync(join(root, 'content', 'security'), { recursive: true })
    const base = JSON.parse(readFileSync(SAMPLE, 'utf8'))
    const notes = [
      ['cve-2099-0001', ['servers-infra']],
      ['cve-2099-0002', ['network', 'unknown-key']],
    ]
    for (const [slug, categories] of notes) {
      writeFileSync(join(root, 'content', 'security', `${slug}.json`), JSON.stringify({ ...base, slug, categories }))
    }
    generateSecurityPages(root)
    const index = readFileSync(join(root, 'security', 'index.html'), 'utf8')
    assert.match(index, /data-cat="servers-infra"[^>]*>Servers &amp; infrastructure <span class="sec-filter-n">1</)
    assert.match(index, /data-cat="network"[^>]*>Network software &amp; protocols <span class="sec-filter-n">1</)
    assert.match(index, /<li data-cat="network">/)
    assert.match(index, /<li data-cat="servers-infra">/)
    assert.doesNotMatch(index, /Networking &amp; servers|unknown-key/)
    const page = readFileSync(join(root, 'security', 'cve-2099-0001', 'index.html'), 'utf8')
    assert.match(page, /href="\/security\/#servers-infra">Servers &amp; infrastructure</)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
