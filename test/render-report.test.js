// The report renderer: layout, summary, verdict rule, closed vocabulary, state block.
const test = require('node:test')
const assert = require('node:assert/strict')
const { render } = require('../skills/preflight/scripts/render-report.js')

const f = (id, severity, over) => ({
  id, severity, lens: 'correctness', file: 'src/a.js', line: 4, claim: `claim ${id} with a | pipe`,
  intended: 'i', observed: '`x > y`', failureCase: 'f', skeptic: severity === 'suggestion' ? 'skipped' : 'confirmed', ...over
})
const pass = { result: 'Pass' }
function input(over = {}) {
  return {
    skillVersion: '0.4.0', date: '2026-12-08', mode: 'default', dryRun: false,
    headSha: 'aaaaaaaaaaaa', baseSha: 'bbbbbbbbbbbb', tier: 'Shared', tierReason: 'shared helper',
    brief: { purpose: 'p', acceptance: ['a works'], outOfScope: [] },
    coverage: { 'a works': 'covered' },
    checks: { scope: pass, tests: { result: 'Pass', label: 'local `npm test`' }, regression: pass, e2e: pass, flagGate: { result: 'Not required' } },
    review: { findings: [], collapsed: { suggestion: [], nit: [] }, rejected: [], carried: [], reviewers: [{}, {}],
      counts: { raised: 0, confirmed: 0, rejected: 0, suppressed: 0, reviewersNotRun: [] } },
    decisions: {},
    ...over
  }
}
const withFindings = (findings, decisions, over) => input({ review: { ...input().review, findings }, decisions, ...over })
const stateOf = md => JSON.parse(md.split('<!-- preflight:state v1\n')[1].split('\n-->')[0])
const row = (md, label) => md.split('\n').find(l => l.startsWith(`| ${label} |`))

test('clean run: verdict, one-line summary, and the shape around it', () => {
  const { markdown, verdict } = render(input())
  assert.equal(verdict, 'Ready for review')
  assert.ok(markdown.startsWith('<!-- preflight -->\n## 🛫 Preflight report\n\n**✅ Ready for review** — No blocking or important bugs found.\n'))
  assert.match(markdown, /`aaaaaaa` vs `bbbbbbb` · Shared tier · 2026-12-08 · default mode · v0\.4\.0\n/)
  assert.match(markdown, /✨ No blocking or important findings\./)
  assert.ok(markdown.endsWith('\n-->\n'))
  assert.doesNotMatch(markdown, /Since the last run|Not verified|Rejected|📸 Proof|For the reviewer/)
})

test('summary sentence and table count by severity and outcome', () => {
  const { markdown } = render(withFindings(
    [f('F-1', 'blocking'), f('F-2', 'blocking'), f('F-3', 'important'), f('F-4', 'suggestion'), f('F-5', 'suggestion', { skeptic: 'skipped' })],
    { 'F-1': { status: 'Fixed' }, 'F-2': { status: 'Fixed' }, 'F-3': { status: 'Fixed' } }))
  assert.match(markdown, /\*\*✅ Ready for review\*\* — 2 blocking and 1 important bugs found — all fixed\. 2 suggestions noted\./)
  assert.equal(row(markdown, '🔴 Blocking'), '| 🔴 Blocking | 2 | 2 | – | – | – |')
  assert.equal(row(markdown, '🟠 Important'), '| 🟠 Important | 1 | 1 | – | – | – |')
  assert.equal(row(markdown, '🔵 Suggestion'), '| 🔵 Suggestion | 2 | – | – | – | 2 |')
  assert.equal(row(markdown, '⚪ Nit'), '| ⚪ Nit | – | – | – | – | – |')

  const mixed = render(withFindings([f('F-1', 'blocking'), f('F-2', 'important'), f('F-3', 'important')],
    { 'F-1': { status: 'Fixed' }, 'F-2': { status: 'Deferred', reason: 'next PR' } })).markdown
  assert.match(mixed, /— 1 blocking and 2 important bugs found — 1 fixed, 1 deferred, 1 open\./)
  assert.match(render(withFindings([f('F-1', 'important')], {})).markdown, /— 1 important bug found — all open\./)
})

test('verdict: open Blocking or red tests → Not ready', () => {
  assert.equal(render(withFindings([f('F-1', 'blocking')], {})).verdict, 'Not ready')
  assert.equal(render(withFindings([f('F-1', 'blocking')], { 'F-1': { status: 'Open — needs author decision' } })).verdict, 'Not ready')
  assert.equal(render(input({ checks: { ...input().checks, tests: { result: 'Fail', label: 'x' } } })).verdict, 'Not ready')
})

test('verdict: deferred Blocking, open Important, unrun tests or a lost reviewer → Ready with open items, explained near the top', () => {
  assert.equal(render(withFindings([f('F-1', 'blocking')], { 'F-1': { status: 'Deferred', reason: 'r' } })).verdict, 'Ready with open items')
  assert.equal(render(withFindings([f('F-1', 'important')], {})).verdict, 'Ready with open items')
  const unrun = render(input({ checks: { ...input().checks, tests: { result: 'Not run', notes: 'no command found' } } }))
  assert.equal(unrun.verdict, 'Ready with open items')
  assert.ok(unrun.markdown.indexOf('**⚠️ Not verified**') < unrun.markdown.indexOf('### 🐛 Findings'))
  assert.match(unrun.markdown, /- Tests: not run — no command found/)
  const lost = input()
  lost.review.counts.reviewersNotRun = ['does-it-work']
  const r = render(lost)
  assert.equal(r.verdict, 'Ready with open items')
  assert.match(r.markdown, /Reviewer `does-it-work` did not return/)
})

test('a finding a skeptic lowered shows from what and why, and holds the verdict while open', () => {
  const lowered = f('F-1', 'suggestion', { skeptic: 'reduced', checkedAs: 'important', raisedAs: 'blocking', skepticReason: 'real clients send uuid4 strings' })
  const { markdown, verdict } = render(withFindings([lowered], {}))
  assert.equal(verdict, 'Ready with open items')
  assert.match(markdown, /\| F-1 \| 🔵 Suggestion \(was 🟠 Important: real clients send uuid4 strings\) \|/)
  assert.equal(render(withFindings([lowered], { 'F-1': { status: 'Fixed' } })).verdict, 'Ready for review')
})

test('unconfirmed findings are marked and explained', () => {
  const { markdown } = render(withFindings([f('F-1', 'important', { skeptic: 'unproven' })], {}))
  assert.match(markdown, /\| F-1 \| 🟠 Important ❓ \|/)
  assert.match(markdown, /- Findings marked ❓ were not confirmed by a skeptic\./)
})

test('intent and checks are one line per item, in the same shape', () => {
  const { markdown } = render(input({
    brief: { purpose: 'p', acceptance: ['a works', 'b works', 'c works'], outOfScope: ['x', 'y'] },
    coverage: { 'a works': 'covered', 'b works': 'uncovered' },
    checks: { ...input().checks, e2e: { result: 'Not run', notes: 'not supported yet' } }
  }))
  const intent = markdown.split('### 🎯 Intent\n')[1].split('\n### ')[0]
  assert.match(intent, /^\*\*Purpose:\*\* p\n- ✅ a works\n- ❌ b works\n- ❔ c works\n\n\*\*Out of scope:\*\* x; y\n\*\*Depth:\*\* Shared — shared helper/)
  const checks = markdown.split('### 🧪 Checks\n')[1].split('\n\n')[0].split('\n')
  assert.deepEqual(checks, [
    '- ✅ **Tests (local `npm test`)**',
    '- ✅ **Regression vs base**',
    '- ⏭️ **End-to-end** — not supported yet',
    '- ✅ **Scope matches the description**',
    '- 🤖 **Review** — 2 reviewers, 0 findings raised'
  ])
})

test('coverage comes from the review when the input has none', () => {
  const { markdown } = render(input({ coverage: undefined, review: { ...input().review, coverage: { 'a works': 'uncovered' } } }))
  assert.match(markdown, /- ❌ a works/)
})

test('proof is hidden unless asked for, and only then can it hold the verdict', () => {
  const hidden = render(input({ checks: { ...input().checks, proof: { result: 'Not produced' } }, proof: '| Test | Base | Head |' }))
  assert.equal(hidden.verdict, 'Ready for review')
  assert.doesNotMatch(hidden.markdown, /Proof/)
  const shown = render(input({ showProof: true, checks: { ...input().checks, proof: { result: 'Not produced', notes: 'changed tests pass on base too' } } }))
  assert.equal(shown.verdict, 'Ready with open items')
  assert.match(shown.markdown, /- ⚠️ \*\*Proof\*\* — changed tests pass on base too/)
  assert.match(shown.markdown, /### 📸 Proof\nNone/)
  assert.throws(() => render(input({ showProof: true })), /checks\.proof\.result/)
})

test('screenshots imply proof and render as a before/after table above the test proof', () => {
  const { markdown } = render(input({
    checks: { ...input().checks, proof: { result: 'Provided' } },
    screenshots: [
      { route: '/orders', before: 'https://github.com/o/r/blob/c/b.png?raw=true', after: 'https://github.com/o/r/blob/c/a.png?raw=true', changed: true },
      { route: '/help', before: 'u1', after: 'u2', changed: false }
    ],
    proof: '| Test | Base | Head |'
  }))
  const section = markdown.split('### 📸 Proof\n')[1].split('\n### ')[0]
  assert.match(section, /^\| Page \| Before \| After \|/)
  assert.match(section, /\| `\/orders` \| <img src="https:\/\/github\.com\/o\/r\/blob\/c\/b\.png\?raw=true" width="400" alt="\/orders before"> \|/)
  assert.match(section, /`\/help` · unchanged/)
  assert.match(section, /\n\n\| Test \| Base \| Head \|/)
})

test('fixed findings show where; open suggestions collapse; no skeptic section', () => {
  const r = render(withFindings([f('F-1', 'blocking'), f('F-2', 'suggestion')], { 'F-1': { status: 'Fixed', commit: '1234567890', evidence: 'quoted fix' } }))
  assert.equal(r.verdict, 'Ready for review')
  assert.match(r.markdown, /✅ Fixed in `1234567` — quoted fix/)
  assert.match(r.markdown, /<summary>💡 Suggestions and nits \(1\)<\/summary>\n\n- F-2 · 🔵 Suggestion · `src\/a\.js:4`/)
  const rejected = render(input({ review: { ...input().review, rejected: [f('F-9', 'blocking', { skepticReason: 'guarded' })] } }))
  assert.doesNotMatch(rejected.markdown.split('<!-- preflight:state v1')[0], /F-9|Rejected/)
  assert.equal(stateOf(rejected.markdown).rejected[0].id, 'F-9')
})

test('a dry-run fix with no commit reads "Fixed in working tree"', () => {
  const r = render(withFindings([f('F-1', 'important')], { 'F-1': { status: 'Fixed' } }, { dryRun: true }))
  assert.match(r.markdown, /Fixed in working tree/)
  assert.match(r.markdown, /· dry run/)
})

test('statuses and check results outside the vocabulary are refused', () => {
  assert.throws(() => render(withFindings([f('F-1', 'important')], { 'F-1': { status: 'Wontfix' } })), /decisions\.F-1\.status/)
  assert.throws(() => render(input({ checks: { ...input().checks, e2e: { result: 'Skipped' } } })), /checks\.e2e\.result/)
})

test('state block parses, holds every finding, and contains no raw ">"; declined findings get a second opinion', () => {
  const { markdown } = render(withFindings([f('F-1', 'blocking'), f('F-2', 'suggestion')], { 'F-1': { status: 'Declined', reason: 'by design -->' } }))
  const json = markdown.split('<!-- preflight:state v1\n')[1].split('\n-->')[0]
  assert.doesNotMatch(json, />/)
  const state = JSON.parse(json)
  assert.deepEqual(state.findings.map(x => [x.id, x.status]), [['F-1', 'Declined'], ['F-2', 'Open']])
  assert.equal(state.findings[0].observed, '`x > y`')
  assert.match(markdown, /🤔 \*\*Worth a second opinion:\*\* F-1/)
})

test('pipes in claims do not break the table', () => {
  const { markdown } = render(withFindings([f('F-1', 'important')], {}))
  assert.match(markdown, /claim F-1 with a \\\| pipe/)
})

test('a re-run says what was resolved, what is still open and what is new, in one line', () => {
  const prior = { findings: [
    { id: 'F-1', severity: 'blocking', status: 'Open', file: 'src/a.js', claim: 'c1' },
    { id: 'F-2', severity: 'important', status: 'Open', file: 'src/b.js', claim: 'c2' }
  ] }
  const review = { ...input().review, findings: [f('F-1', 'blocking'), f('F-2', 'important'), f('F-3', 'important')] }
  const { markdown } = render(input({ review, prior, decisions: { 'F-1': { status: 'Fixed', commit: 'abcdef0' } } }))
  assert.match(markdown, /\*\*🔁 Since the last run:\*\* 1 resolved \(F-1\) · 1 still open \(F-2\) · 1 new \(F-3\)/)
})

test('prior findings not raised this run stay on the record and in the state', () => {
  const prior = { findings: [
    { id: 'F-1', severity: 'blocking', status: 'Fixed in abcdef0123', commit: 'abcdef0123', evidence: 'esc() added', file: 'a.js', claim: 'x' },
    { id: 'F-2', severity: 'nit', status: 'Open', file: 'b.css', claim: 'y' },
    { id: 'F-3', severity: 'important', status: 'Deferred', reason: 'ticket 9', file: 'c.js', claim: 'z' }
  ] }
  const { markdown, verdict } = render(input({ prior, review: { ...input().review, findings: [f('F-9', 'important')] },
    decisions: { 'F-1': { status: 'Fixed', commit: 'abcdef0123', evidence: 're-verified after push' }, 'F-9': { status: 'Deferred', reason: 'next PR' } } }))
  assert.deepEqual(stateOf(markdown).findings.map(x => [x.id, x.status]).sort(), [['F-1', 'Fixed in abcdef0123'], ['F-2', 'Open'], ['F-3', 'Deferred'], ['F-9', 'Deferred']])
  assert.match(markdown, /\| F-1 \| 🔴 Blocking \| .* ✅ Fixed in `abcdef0` — re-verified after push \|/)
  assert.match(markdown, /\| F-3 \| 🟠 Important \| .* 📌 Deferred — ticket 9 \|/)
  assert.equal(verdict, 'Ready with open items')
})

test('the state block stays plain text', () => {
  const { markdown } = render(withFindings([f('F-1', 'blocking'), f('F-2', 'important')], { 'F-1': { status: 'Fixed', commit: 'abcdef0' } }))
  assert.doesNotMatch(markdown.split('<!-- preflight:state v1\n')[1], /[🔴🟠🔵⚪✅🔓📌🚫🎯❓]/u)
})

test('lite: labelled, never green, explained, and marked in the state', () => {
  const { markdown, verdict } = render(input({ lite: true }))
  assert.equal(verdict, 'Ready with open items')
  assert.match(markdown, /^\*\*🟡 Ready with open items\*\*/m)
  assert.match(markdown, /· lite run/)
  assert.match(markdown, /- Lite run: one reviewer, no skeptics/)
  assert.equal(stateOf(markdown).lite, true)
  assert.equal(render(withFindings([f('F-1', 'blocking')], {}, { lite: true })).verdict, 'Not ready')
  assert.equal(stateOf(render(input()).markdown).lite, false)
})

test('a line locate.js could not confirm is shown as approximate', () => {
  const { markdown } = render(withFindings([f('F-1', 'important', { line: 92, lineChecked: false }), f('F-2', 'important', { file: 'b.js', line: 7, lineChecked: true })], {}))
  assert.match(markdown, /`src\/a\.js:~92`/)
  assert.match(markdown, /`b\.js:7`/)
})

test('--as-posted renders a dry run as the report to post', () => {
  const { execFileSync } = require('node:child_process')
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'psr-rr-')), 'input.json')
  fs.writeFileSync(file, JSON.stringify(input({ dryRun: true })))
  const script = path.join(__dirname, '../skills/preflight/scripts/render-report.js')
  assert.match(execFileSync('node', [script, file], { stdio: 'pipe' }).toString(), /· dry run/)
  assert.doesNotMatch(execFileSync('node', [script, file, '--as-posted'], { stdio: 'pipe' }).toString(), /dry run/)
})
