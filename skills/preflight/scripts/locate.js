#!/usr/bin/env node
// Checks each finding's line against the file as it is now. Reviewers quote
// the code they mean in `observed`, but the line they cite can be off (read
// from a diff hunk rather than the file). This finds the quoted code in the
// file and moves the line to where it is.
//
//   node locate.js <review result.json> --repo <root>     (rewrites the file in place)
//
// Each finding gets `lineChecked`: true when the quoted code was found (its
// line is set to the nearest match; `citedLine` keeps the reviewer's number if
// it moved), false when no quoted line could be found in the file. Prints
// {"checked", "moved", "unverified"}.
'use strict'
const fs = require('fs')
const path = require('path')

// Lines of code quoted in `observed`: backticked spans and plain lines, trimmed,
// long enough to mean something.
function fragments(observed) {
  const text = String(observed || '')
  const out = new Set()
  for (const m of text.matchAll(/`([^`\n]+)`/g)) out.add(m[1].trim())
  for (const raw of text.replace(/`/g, '').split('\n')) {
    const line = raw.trim().replace(/^\S+:\d+\s+/, '')   // drop a "file.js:12 " prefix
    if (line) out.add(line)
  }
  return [...out].filter(f => f.length >= 8 && /[A-Za-z]/.test(f) && /[^\w\s]/.test(f))
}

function locate(finding, fileLines) {
  const frags = fragments(finding.observed)
  const hits = []
  fileLines.forEach((l, i) => { if (frags.some(f => l.includes(f) || f.includes(l.trim()) && l.trim().length >= 12)) hits.push(i + 1) })
  if (!hits.length) return { found: false }
  const cited = Number.isFinite(finding.line) ? finding.line : hits[0]
  const nearest = hits.reduce((a, b) => (Math.abs(b - cited) < Math.abs(a - cited) ? b : a))
  return { found: true, line: nearest }
}

function main(argv) {
  const file = argv[0]
  const repoIdx = argv.indexOf('--repo')
  if (!file || repoIdx === -1) throw new Error('usage: locate.js <result.json> --repo <root>')
  const repo = path.resolve(argv[repoIdx + 1])
  const result = JSON.parse(fs.readFileSync(file, 'utf8'))
  const cache = new Map()
  const linesOf = rel => {
    if (!cache.has(rel)) {
      try { cache.set(rel, fs.readFileSync(path.join(repo, rel), 'utf8').split('\n')) } catch { cache.set(rel, null) }
    }
    return cache.get(rel)
  }
  const tally = { checked: 0, moved: 0, unverified: 0 }
  const lists = [result.findings, result.collapsed && result.collapsed.suggestion, result.collapsed && result.collapsed.nit,
    result.carried, result.rejected, result.introduced]
  for (const list of lists) {
    for (const f of list || []) {
      const lines = f.file && linesOf(f.file)
      if (!lines) { f.lineChecked = false; tally.unverified++; continue }
      const r = locate(f, lines)
      tally.checked++
      if (!r.found) { f.lineChecked = false; tally.unverified++; continue }
      if (r.line !== f.line) { if (Number.isFinite(f.line)) f.citedLine = f.line; f.line = r.line; tally.moved++ }
      f.lineChecked = true
    }
  }
  fs.writeFileSync(file, JSON.stringify(result, null, 2))
  return tally
}

module.exports = { main, fragments, locate }

if (require.main === module) {
  try {
    process.stdout.write(`${JSON.stringify(main(process.argv.slice(2)))}\n`)
  } catch (e) {
    process.stderr.write(`locate: ${e.message}\n`)
    process.exit(1)
  }
}
