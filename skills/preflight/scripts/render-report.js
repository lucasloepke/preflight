#!/usr/bin/env node
// Renders the PR comment from report-template.md's rules: fixed sections,
// closed status vocabulary, the verdict rule and the state block — in code, so
// none of it is written by hand.
//
//   node render-report.js <input.json> [--as-posted] > report.md     (verdict on stderr)
//   --as-posted renders a dry run's input as the report to post, without the dry-run label
//
// input.json:
// {
//   "skillVersion": optional, defaults to .claude-plugin/plugin.json's version, "date": "2026-11-18", "mode": "default" | "dont-stop", "dryRun": false,
//   "headSha": "…", "baseSha": "…", "tier": "Shared", "tierReason": "one line",
//   "brief": { confirmed brief },
//   "coverage": { "<acceptance criterion>": "covered" | "uncovered" },        optional; defaults to review.coverage
//   "checks": {                                    each { result, notes? }; label only for tests
//     "scope":      Pass | Fail
//     "tests":      Pass | Fail | Pending | Not run          + "label": "CI @ `abc1234`" or "local `npm test`"
//     "regression": Pass | Fail | Not run
//     "e2e":        Pass | Fail | Not run
//     "proof":      Provided | Not produced | Not run | Not required   (only with showProof)
//     "flagGate":   Pass | Fail | Not required
//   },
//   "showProof": true                                                            optional (--proof): show the Proof
//                  check and section, and let missing proof hold the verdict; screenshots imply it
//   "proof": "markdown for the Proof section",                                  optional
//   "screenshots": [{ "route", "before": url, "after": url, "changed" }],         optional
//                  (published URLs; rendered as a before/after table above "proof")
//   "review": { the review workflow's result },
//   "decisions": { "F-…": { "status": "Fixed" | "Open" | "Open — needs author decision" | "Deferred"
//                           | "Declined" | "Pre-existing", "commit": "sha", "evidence": "…", "reason": "…" } },
//   "prior": { the previous state block },                                      optional (--update)
//   "keptUnexplained": ["…"], "notVerified": ["…"], "invalidAgents": ["label"]   optional
//   "lite": true                                                                 optional (also read from review.lite):
//                  labelled, verdict capped at Ready with open items, marked in the state
// }
'use strict'
const fs = require('fs')

const STATUSES = ['Fixed', 'Open', 'Open — needs author decision', 'Deferred', 'Declined', 'Pre-existing']
const RESULTS = {
  scope: ['Pass', 'Fail'],
  tests: ['Pass', 'Fail', 'Pending', 'Not run'],
  regression: ['Pass', 'Fail', 'Not run'],
  e2e: ['Pass', 'Fail', 'Not run'],
  // Not produced: owed and producible, but it did not come out — caps the verdict.
  // Not run: a kind of proof this version cannot make yet (screenshots) — shown, no cap.
  proof: ['Provided', 'Not produced', 'Not run', 'Not required'],
  flagGate: ['Pass', 'Fail', 'Not required']
}
const RANK = { nit: 0, suggestion: 1, important: 2, blocking: 3 }

// Presentation only: every emoji sits next to its word, and the state block
// stays plain text.
const VERDICT_ICON = { 'Ready for review': '✅', 'Ready with open items': '🟡', 'Not ready': '⛔' }
const RESULT_ICON = { Pass: '✅', Fail: '❌', Pending: '⏳', 'Not run': '⏭️', Provided: '✅', 'Not produced': '⚠️', 'Not required': '➖' }
const SEVERITY_ICON = { blocking: '🔴', important: '🟠', suggestion: '🔵', nit: '⚪' }
const STATUS_ICON = { Fixed: '✅', Open: '🔓', 'Open — needs author decision': '✋', Deferred: '📌', Declined: '🚫', 'Pre-existing': '🕰️' }

const cap = s => s.charAt(0).toUpperCase() + s.slice(1)
const sev = s => `${SEVERITY_ICON[s] || ''} ${cap(s)}`.trim()
const res = r => `${RESULT_ICON[r] || ''} ${r}`.trim()
const cell = s => String(s == null ? '' : s).replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim()
const short = (s, n) => { const t = cell(s); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
// `file:~N` when locate.js could not find the quoted code: the line is the reviewer's guess.
const loc = f => `\`${f.file}${f.line ? `:${f.lineChecked === false ? '~' : ''}${f.line}` : ''}\``
const ids = list => (list.length ? list.join(', ') : 'None')

function render(input) {
  const errors = []
  const review = input.review || {}
  const checks = input.checks || {}
  // Proof is shown, and counts toward the verdict, only when asked for (--proof)
  // or when screenshots were taken.
  const showProof = input.showProof === true || (input.screenshots || []).length > 0
  if (!showProof && !checks.proof) checks.proof = { result: 'Not required' }
  if (!checks.flagGate) checks.flagGate = { result: 'Not required' }
  for (const [k, allowed] of Object.entries(RESULTS)) {
    const r = checks[k] && checks[k].result
    if (!allowed.includes(r)) errors.push(`checks.${k}.result must be one of ${allowed.join(' / ')}, got ${JSON.stringify(r)}`)
  }
  const decisions = input.decisions || {}
  for (const [id, d] of Object.entries(decisions)) {
    if (!STATUSES.includes(d.status)) errors.push(`decisions.${id}.status must be one of ${STATUSES.join(' / ')}, got ${JSON.stringify(d.status)}`)
  }
  if (errors.length) throw new Error(errors.join('\n'))

  // Every finding this report covers, with its final status.
  const priorById = Object.fromEntries(((input.prior && input.prior.findings) || []).map(f => [f.id, f]))
  const current = [...(review.findings || []), ...((review.collapsed && review.collapsed.suggestion) || []),
    ...((review.collapsed && review.collapsed.nit) || [])]
  const all = []
  for (const f of current) {
    const d = decisions[f.id] || {}
    all.push({ ...f, status: d.status || 'Open', commit: d.commit || '', evidence: d.evidence || '', reason: d.reason || '' })
  }
  for (const f of review.carried || []) {
    const p = priorById[f.id] || {}
    const d = decisions[f.id] || {}
    all.push({ ...f, status: d.status || baseStatus(p.status || f.priorStatus), commit: d.commit || p.commit || '',
      evidence: d.evidence || p.evidence || '', reason: d.reason || p.reason || '', carried: true })
  }
  // Prior findings not raised this run (a scoped --update, or simply not seen
  // again) stay on the record with their prior status, or an updated decision
  // (e.g. from re-verification). Dropping them would let a later run raise them again.
  const present = new Set(all.map(f => f.id))
  for (const p of Object.values(priorById)) {
    if (present.has(p.id) || !(p.severity in RANK)) continue
    const d = decisions[p.id] || {}
    all.push({ ...p, status: d.status || baseStatus(p.status), commit: d.commit || p.commit || '',
      evidence: d.evidence || p.evidence || '', reason: d.reason || p.reason || '', carried: true })
  }
  all.sort((a, b) => RANK[b.severity] - RANK[a.severity])

  const serious = f => RANK[f.severity] >= RANK.important
  const isOpen = f => f.status.startsWith('Open')
  const fixed = f => f.status === 'Fixed'
  const testsRed = checks.tests.result === 'Fail'
  const reviewersNotRun = (review.counts && review.counts.reviewersNotRun) || []

  let verdict
  if (all.some(f => f.severity === 'blocking' && isOpen(f)) || testsRed) verdict = 'Not ready'
  else if (all.some(f => serious(f) && (isOpen(f) || f.status === 'Deferred' || f.status === 'Declined')) ||
    ['Pending', 'Not run'].includes(checks.tests.result) || (showProof && checks.proof.result === 'Not produced') ||
    reviewersNotRun.length ||
    // a skeptic lowered it below Important, but a reviewer saw a real defect: not a green light while it is open
    all.some(f => f.skeptic === 'reduced' && RANK[f.checkedAs || f.raisedAs] >= RANK.important && isOpen(f))) verdict = 'Ready with open items'
  else verdict = 'Ready for review'
  // A lite run is a quick look (one reviewer, no skeptics): never a green light.
  const lite = input.lite === true || review.lite === true
  if (lite && verdict === 'Ready for review') verdict = 'Ready with open items'

  const statusCell = f => {
    if (fixed(f)) {
      const where = `✅ ${f.commit ? `Fixed in \`${f.commit.slice(0, 7)}\`` : 'Fixed in working tree'}`
      return f.evidence ? `${where} — ${short(f.evidence, 120)}` : where
    }
    const status = `${STATUS_ICON[f.status]} ${f.status}`
    return f.reason ? `${status} — ${short(f.reason, 120)}` : status
  }
  // Severity as reported, plus what a reader needs to weigh it: a skeptic that
  // lowered it says from what and why; a finding no skeptic could settle is marked.
  const sevCell = f => {
    let t = sev(f.severity)
    const before = f.checkedAs || f.raisedAs
    if (f.skeptic === 'reduced' && before && before !== f.severity) t += ` (was ${sev(before)}${f.skepticReason ? `: ${short(f.skepticReason, 100)}` : ''})`
    if (f.skeptic === 'unproven') t += ' ❓'
    return t
  }

  const reducedFromSerious = f => f.skeptic === 'reduced' && RANK[f.checkedAs || f.raisedAs] >= RANK.important
  const table = all.filter(f => serious(f) || fixed(f) || reducedFromSerious(f))
  const notTaken = all.filter(f => !table.includes(f))
  const brief = input.brief || {}
  const coverage = input.coverage || review.coverage || {}
  const c = review.counts || {}
  const reviewerCount = (review.reviewers || []).length

  const notVerified = [
    ...(lite ? ['Lite run: one reviewer, no skeptics, and no tests, fixes or verification beyond what is shown — a quick look, not a full review.'] : []),
    ...(input.notVerified || [])
  ]
  for (const [k, label] of [['tests', 'Tests'], ['regression', 'Regression vs base'], ['e2e', 'End-to-end']]) {
    if (checks[k].result === 'Not run') notVerified.push(`${label}: not run${checks[k].notes ? ` — ${checks[k].notes}` : ''}`)
  }
  if (showProof && ['Not produced', 'Not run'].includes(checks.proof.result)) {
    notVerified.push(`Proof: ${checks.proof.result.toLowerCase()}${checks.proof.notes ? ` — ${checks.proof.notes}` : ''}`)
  }
  if (all.some(f => f.skeptic === 'unproven' && !fixed(f))) notVerified.push('Findings marked ❓ were not confirmed by a skeptic.')
  for (const r of reviewersNotRun) notVerified.push(`Reviewer \`${r}\` did not return; its lenses were not covered.`)
  for (const a of input.invalidAgents || []) notVerified.push(`Agent \`${a}\` returned an unreadable answer and counts as not run.`)

  const secondOpinion = [
    ...all.filter(f => f.severity === 'blocking' && (f.status === 'Deferred' || f.status === 'Declined')),
    ...all.filter(f => f.severity !== 'blocking' && f.status === 'Declined')
  ].map(f => f.id)

  // --- one-sentence summary --------------------------------------------------
  const count = (n, word) => `${n} ${word}`
  const bySev = s => all.filter(f => f.severity === s)
  const seriousAll = all.filter(serious)
  const dispositions = list => [
    ['fixed', list.filter(fixed).length], ['deferred', list.filter(f => f.status === 'Deferred').length],
    ['declined', list.filter(f => f.status === 'Declined').length], ['open', list.filter(isOpen).length]
  ].filter(([, n]) => n)
  let summary
  if (!seriousAll.length) summary = 'No blocking or important bugs found.'
  else {
    const parts = [['blocking', bySev('blocking').length], ['important', bySev('important').length]].filter(([, n]) => n).map(([w, n]) => count(n, w))
    const d = dispositions(seriousAll)
    const tail = d.length === 1 ? `all ${d[0][0]}` : d.map(([w, n]) => `${n} ${w}`).join(', ')
    summary = `${parts.join(' and ')} bug${seriousAll.length === 1 ? '' : 's'} found — ${tail}.`
  }
  const minor = [['suggestion', bySev('suggestion').length], ['nit', bySev('nit').length]].filter(([, n]) => n)
  if (minor.length) summary += ` ${minor.map(([w, n]) => `${n} ${w}${n === 1 ? '' : 's'}`).join(' and ')} noted.`

  const lines = []
  const out = s => lines.push(s)
  out('<!-- preflight -->')
  out('## 🛫 Preflight report')
  out('')
  out(`**${VERDICT_ICON[verdict]} ${verdict}** — ${summary}`)
  out(`\`${(input.headSha || '').slice(0, 7)}\` vs \`${(input.baseSha || '').slice(0, 7)}\` · ${input.tier} tier · ${input.date} · ${input.mode === 'dont-stop' ? "don't-stop" : 'default'} mode · v${input.skillVersion}${lite ? ' · lite run' : ''}${input.dryRun ? ' · dry run' : ''}`)
  out('')
  const z = n => (n ? String(n) : '–')
  out('| | Found | Fixed | Deferred | Declined | Open |')
  out('|---|---|---|---|---|---|')
  for (const s of ['blocking', 'important', 'suggestion', 'nit']) {
    const l = bySev(s)
    out(`| ${sev(s)} | ${z(l.length)} | ${z(l.filter(fixed).length)} | ${z(l.filter(f => f.status === 'Deferred').length)} | ${z(l.filter(f => f.status === 'Declined').length)} | ${z(l.filter(isOpen).length)} |`)
  }
  out('')
  if (notVerified.length) {
    out('**⚠️ Not verified**')
    for (const n of notVerified) out(`- ${cell(n)}`)
    out('')
  }
  if (input.prior) {
    const priorIds = Object.keys(priorById)
    const byId = Object.fromEntries(all.map(f => [f.id, f]))
    const resolved = priorIds.filter(id => byId[id] && fixed(byId[id]) && priorById[id].status && !/^Fixed/.test(priorById[id].status))
    const carried = priorIds.filter(id => byId[id] && isOpen(byId[id]))
    const fresh = all.filter(f => !priorById[f.id]).map(f => f.id)
    out(`**🔁 Since the last run:** ${resolved.length} resolved${resolved.length ? ` (${resolved.join(', ')})` : ''} · ${carried.length} still open${carried.length ? ` (${carried.join(', ')})` : ''} · ${fresh.length} new${fresh.length ? ` (${fresh.join(', ')})` : ''}`)
    out('')
  }
  out('### 🐛 Findings')
  if (table.length) {
    out('| ID | Severity | Location | Issue | Status |')
    out('|---|---|---|---|---|')
    for (const f of table) out(`| ${f.id} | ${sevCell(f)} | ${loc(f)} | ${cell(f.claim)} | ${statusCell(f)} |`)
  } else {
    out('✨ No blocking or important findings.')
  }
  if (notTaken.length) {
    out('')
    out(`<details><summary>💡 Suggestions and nits (${notTaken.length})</summary>`)
    out('')
    out(notTaken.map(f => `- ${f.id} · ${sevCell(f)} · ${loc(f)} — ${cell(f.claim)}${f.status !== 'Open' ? ` · ${STATUS_ICON[f.status] || ''} ${f.status}` : ''}`).join('\n'))
    out('')
    out('</details>')
  }
  out('')

  // Intent and checks: one line per item, the same shape for both.
  const COVERAGE_ICON = { covered: '✅', uncovered: '❌' }
  out('### 🎯 Intent')
  out(`**Purpose:** ${cell(brief.purpose)}`)
  for (const a of brief.acceptance || []) out(`- ${COVERAGE_ICON[coverage[a]] || '❔'} ${cell(a)}`)
  const meta = [
    (brief.outOfScope || []).length ? `**Out of scope:** ${brief.outOfScope.map(cell).join('; ')}` : '',
    input.tierReason ? `**Depth:** ${input.tier} — ${cell(input.tierReason)}` : ''
  ].filter(Boolean)
  if (meta.length) { out(''); for (const m of meta) out(m) }
  out('')
  out('### 🧪 Checks')
  const checkLine = (icon, label, note) => out(`- ${icon} **${label}**${note ? ` — ${short(note, 140)}` : ''}`)
  checkLine(RESULT_ICON[checks.tests.result], `Tests${checks.tests.label ? ` (${cell(checks.tests.label)})` : ''}`, checks.tests.notes || (checks.tests.result === 'Pass' ? '' : checks.tests.result.toLowerCase()))
  checkLine(RESULT_ICON[checks.regression.result], 'Regression vs base', checks.regression.notes)
  checkLine(RESULT_ICON[checks.e2e.result], 'End-to-end', checks.e2e.notes || (checks.e2e.result === 'Not run' ? 'not run' : ''))
  checkLine(RESULT_ICON[checks.scope.result], 'Scope matches the description', checks.scope.notes)
  checkLine(reviewersNotRun.length ? '⚠️' : '🤖', 'Review', `${reviewerCount} reviewer${reviewerCount === 1 ? '' : 's'}, ${c.raised || 0} finding${c.raised === 1 ? '' : 's'} raised${c.suppressed ? `, ${c.suppressed} suppressed by repo rules` : ''}${reviewersNotRun.length ? `; not run: ${reviewersNotRun.join(', ')}` : ''}`)
  if (checks.flagGate.result !== 'Not required') checkLine(RESULT_ICON[checks.flagGate.result], 'Feature flag', checks.flagGate.notes)
  if (showProof) checkLine(RESULT_ICON[checks.proof.result], 'Proof', checks.proof.notes || checks.proof.result.toLowerCase())
  out('')

  if (showProof) {
    out('### 📸 Proof')
    const shots = input.screenshots || []
    if (shots.length) {
      out('| Page | Before | After |')
      out('|---|---|---|')
      for (const s of shots) {
        const label = `\`${cell(s.route)}\`${s.changed ? '' : ' · unchanged'}`
        out(`| ${label} | <img src="${s.before}" width="400" alt="${cell(s.route)} before"> | <img src="${s.after}" width="400" alt="${cell(s.route)} after"> |`)
      }
      if (input.proof) out('')
    }
    if (input.proof) out(input.proof)
    if (!shots.length && !input.proof) out('None')
    out('')
  }

  const look = [...new Set(all.filter(f => serious(f) && !fixed(f)).map(f => f.file))]
  const notes = [
    look.length ? `👀 **Look first:** ${look.map(f => `\`${f}\``).join(', ')}` : '',
    secondOpinion.length ? `🤔 **Worth a second opinion:** ${secondOpinion.join(', ')}` : '',
    (input.keptUnexplained || []).length ? `➕ **Beyond the description:** ${input.keptUnexplained.map(cell).join('; ')}` : ''
  ].filter(Boolean)
  if (notes.length) {
    out('### 📝 For the reviewer')
    for (const n of notes) out(n)
    out('')
  }

  const state = {
    reviewedSha: input.headSha, baseSha: input.baseSha, mode: input.mode, tier: input.tier, skill: input.skillVersion, lite,
    brief, checks: Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, v.result])),
    findings: all.map(f => ({
      id: f.id, file: f.file, line: f.line, lens: f.lens, severity: f.severity, claim: f.claim,
      intended: f.intended, observed: f.observed, failureCase: f.failureCase, skeptic: f.skeptic,
      status: fixed(f) ? (f.commit ? `Fixed in ${f.commit}` : 'Fixed') : f.status,
      commit: f.commit || undefined, evidence: f.evidence || undefined, reason: f.reason || undefined
    })),
    rejected: (review.rejected || []).map(f => ({ id: f.id, file: f.file, line: f.line, severity: f.severity, claim: f.claim, reason: f.skepticReason }))
  }
  out('<!-- preflight:state v1')
  out(JSON.stringify(state).replace(/>/g, '\\u003e'))
  out('-->')
  return { markdown: `${lines.join('\n')}\n`, verdict }
}

// A prior state's status ("Fixed in abc", "Deferred") → the closed vocabulary.
function baseStatus(s) {
  const t = String(s || 'Open')
  if (/^Fixed/.test(t)) return 'Fixed'
  return STATUSES.find(v => v === t) || (t.startsWith('Open') ? 'Open' : 'Open')
}

// The installed version, from the plugin manifest (node resolves the skill's
// symlink, so this finds the repo the skill lives in).
function installedVersion() {
  try {
    const manifest = require('path').resolve(__dirname, '..', '..', '..', '.claude-plugin', 'plugin.json')
    return JSON.parse(fs.readFileSync(manifest, 'utf8')).version || 'unknown'
  } catch { return 'unknown' }
}

module.exports = { render, installedVersion }

if (require.main === module) {
  // --as-posted: render a dry run's input as the report to post (no "dry run" label).
  const file = process.argv[2]
  if (!file) { process.stderr.write('usage: render-report.js <input.json> [--as-posted]\n'); process.exit(1) }
  try {
    const input = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (process.argv.includes('--as-posted')) input.dryRun = false
    if (!input.skillVersion) input.skillVersion = installedVersion()
    const { markdown, verdict } = render(input)
    process.stdout.write(markdown)
    process.stderr.write(`verdict: ${verdict}\n`)
  } catch (e) {
    process.stderr.write(`render-report: ${e.message}\n`)
    process.exit(1)
  }
}
