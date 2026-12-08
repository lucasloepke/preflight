# Report comment template

The single source for the PR comment. Fixed section order, fixed headings,
fixed table columns. The summary table always has all four severity rows;
parts with nothing to say (*Not verified*, *Since the last run*, *For the
reviewer*, the suggestions block, Proof without `--proof`) are left out.

`scripts/render-report.js` implements everything in this file; change the two
together, and keep `test/render-report.test.js` passing.

## Rendering rules

- Line 1 is exactly `<!-- preflight -->`. The last line is exactly `-->`,
  closing the state block. `scripts/post-report.sh` refuses anything else.
- Severity in tables: `Blocking`, `Important`, `Suggestion`, `Nit`.
- Status is one of: `Fixed in <sha>`, `Open`, `Open — needs author decision`,
  `Deferred`, `Declined`, `Pre-existing`. Nothing else. A reason follows after
  ` — `.
- Emojis are decoration and always sit before their word, never instead of it.
  The state block has none. The set is fixed:

  | Kind | Emoji |
  |---|---|
  | Verdict | ✅ Ready for review · 🟡 Ready with open items · ⛔ Not ready |
  | Severity | 🔴 Blocking · 🟠 Important · 🔵 Suggestion · ⚪ Nit |
  | Check result | ✅ Pass / Provided · ❌ Fail · ⏳ Pending · ⏭️ Not run · ⚠️ Not produced · ➖ Not required |
  | Coverage | ✅ covered · ❌ uncovered · ❔ not checked |
  | Findings | ❓ not confirmed by a skeptic · (was …) lowered by a skeptic · `path:~N` line not confirmed |
  | Status | ✅ Fixed · 🔓 Open · ✋ Open — needs author decision · 📌 Deferred · 🚫 Declined · 🕰️ Pre-existing |
  | Review row | 🤖 all reviewers returned · ⚠️ some did not |
  | Headings | 🛫 report · 🐛 Findings · 🎯 Intent · 🧪 Checks · 📸 Proof · 📝 For the reviewer · ⚠️ Not verified · 🔁 Since the last run |
- The Findings table lists every Blocking and Important finding, every fixed
  one, and any a skeptic lowered from Important or Blocking. Other
  Suggestions and Nits go in the collapsed block under it.
- Commit SHAs are filled in after the commits exist; in a dry run a fixed
  finding reads `Fixed in working tree`.
- Checks and acceptance criteria are one line each: icon, label, then a short
  note after ` — `. A check that did not run says `Not run` with the reason,
  and is also listed under *Not verified*; it is never left out or reported as
  `Pass`. The feature-flag line appears only when the ticket asks for a flag.

## Verdict — first match wins

1. **Not ready** — any Blocking finding is `Open`, or tests are red.
2. **Ready with open items** — any Blocking or Important finding is open,
   deferred or declined; or a finding a skeptic lowered from Important or
   Blocking is still open; or tests are pending or were not run; or, with
   `--proof`, owed proof was not produced (`Not produced`; `Not run` — a kind
   this version cannot make yet, such as screenshots without `--screenshots`,
   does not cap); or a reviewer did not return; or it is a lite run.
3. **Ready for review** — otherwise, regardless of Suggestions and Nits.

A Blocking finding the author deferred or declined does not hold the verdict
at *Not ready*, but is listed under *Worth a second opinion*.

## State block

One JSON object, on the lines between `<!-- preflight:state v1` and
`-->`. Severities lower-case (`blocking`); `status` uses the status vocabulary
above; `skeptic` is `confirmed`, `reduced`, `unproven` or `skipped`. Write
every `>` inside the JSON as `>` so no string can close the comment
early. Include every finding ever raised on this PR — fixed, open, deferred,
declined, and Suggestions and Nits not taken — because a finding missing from
state will be raised again.

```json
{"reviewedSha":"", "baseSha":"", "mode":"default", "tier":"Shared", "skill":"0.1.0",
 "brief":{"purpose":"", "acceptance":[], "outOfScope":[], "tiers":[], "unexplained":[], "description":"sufficient", "flagGate":{"required":false}},
 "checks":{"scope":"", "tests":"", "regression":"", "e2e":"", "proof":"", "flagGate":""},
 "findings":[{"id":"", "file":"", "line":0, "lens":"", "severity":"", "claim":"", "intended":"", "observed":"", "failureCase":"", "skeptic":"", "status":"", "reason":""}],
 "rejected":[{"id":"", "file":"", "line":0, "severity":"", "claim":"", "reason":""}]}
```

## Template

The first screen answers "can this be reviewed, and what is left": the verdict
with one sentence, a count of findings by severity and outcome, and anything
that was not verified. Detail follows; empty parts are left out. Proof appears
only with `--proof` (or `--screenshots`). Skeptic rejections are not shown —
they stay in the state block.

```markdown
<!-- preflight -->
## 🛫 Preflight report

**⛔ Not ready** — 2 blocking and 1 important bugs found — 1 fixed, 1 deferred, 1 open. 3 suggestions noted.
`<head>` vs `<base>` · Shared tier · <date> · default mode · v<version>[ · lite run][ · dry run]

| | Found | Fixed | Deferred | Declined | Open |
|---|---|---|---|---|---|
| 🔴 Blocking | 2 | 1 | – | – | 1 |
| 🟠 Important | 1 | – | 1 | – | – |
| 🔵 Suggestion | 3 | – | – | – | 3 |
| ⚪ Nit | – | – | – | – | – |

**⚠️ Not verified**                                  ← only when something was not
- End-to-end: not run — not supported yet

**🔁 Since the last run:** 1 resolved (F-…) · 1 still open (F-…) · 1 new (F-…)   ← re-runs only

### 🐛 Findings
| ID | Severity | Location | Issue | Status |
|---|---|---|---|---|
| F-3fa9c1 | 🔴 Blocking | `path:line` | … | ✅ Fixed in `<sha>` — <quote of the fixing code> |
| F-b07d42 | 🔴 Blocking ❓ | `path:~line` | … | ✋ Open — needs author decision |
| F-58e1aa | 🟠 Important | `path:line` | … | 📌 Deferred — <reason> |
| F-c2946f | 🔵 Suggestion (was 🟠 Important: <skeptic's reason>) | `path:line` | … | 🔓 Open |
<details><summary>💡 Suggestions and nits (n)</summary> … </details>

### 🎯 Intent
**Purpose:** <purpose>
- ✅ <acceptance criterion with a test that would fail if it broke>
- ❌ <criterion with no such test>
- ❔ <criterion nobody checked>

**Out of scope:** <…>
**Depth:** Shared — <why>

### 🧪 Checks
- ✅ **Tests (CI @ `<sha>`)**
- ✅ **Regression vs base** — <note>
- ⏭️ **End-to-end** — not supported yet
- ✅ **Scope matches the description**
- 🤖 **Review** — 2 reviewers, 5 findings raised
- ✅ **Proof** — <note>                                ← with --proof only

### 📸 Proof                                           ← with --proof only
| Page | Before | After |  (screenshots, with --screenshots)
| Test | Base | Head |    (behaviour proof)

### 📝 For the reviewer                                ← only when there is something
👀 **Look first:** <files with open Blocking / Important findings>
🤔 **Worth a second opinion:** <declined findings; deferred Blocking>
➕ **Beyond the description:** <unexplained changes the author kept>

<!-- preflight:state v1
<state JSON>
-->
```

In the Findings table, a severity followed by ❓ was not confirmed by a skeptic,
and `(was …: reason)` means a skeptic lowered it. `path:~N` means the quoted code
was not found in the file, so the line is the reviewer's guess.
