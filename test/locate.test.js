// locate.js: findings' lines are checked against the file and corrected.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { main, fragments } = require('../skills/preflight/scripts/locate.js')

const FILE = [
  'def create_project(input):',          // 1
  '    name = input.name',                // 2
  '    try:',                             // 3
  '        request_id = uuid.UUID(input.request_id)',  // 4
  '    except AttributeError:',           // 5
  '        raise BadInput()',             // 6
  '    return save(name, request_id)',    // 7
  ''
].join('\n')

function setup(findings) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'psr-loc-'))
  fs.mkdirSync(path.join(repo, 'app'))
  fs.writeFileSync(path.join(repo, 'app/handler.py'), FILE)
  const file = path.join(repo, 'result.json')
  fs.writeFileSync(file, JSON.stringify({ findings, collapsed: { suggestion: [], nit: [] }, rejected: [] }))
  return { repo, file, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) }
}

test('fragments: backticked spans and plain code lines, not prose', () => {
  assert.deepEqual(fragments('`request_id = uuid.UUID(input.request_id)` accepts anything').sort(),
    ['request_id = uuid.UUID(input.request_id)', 'request_id = uuid.UUID(input.request_id) accepts anything'].sort())
  assert.deepEqual(fragments('no code here at all'), [])
})

test('a line cited from a diff offset is moved to where the quoted code is', () => {
  const s = setup([
    { id: 'F-1', file: 'app/handler.py', line: 92, observed: '`request_id = uuid.UUID(input.request_id)`' },
    { id: 'F-2', file: 'app/handler.py', line: 5, observed: 'except AttributeError:' },
    { id: 'F-3', file: 'app/handler.py', line: 40, observed: 'some prose that quotes nothing' },
    { id: 'F-4', file: 'app/missing.py', line: 3, observed: '`x = y()`' }
  ])
  assert.deepEqual(main([s.file, '--repo', s.repo]), { checked: 3, moved: 1, unverified: 2 })
  const by = Object.fromEntries(s.read().findings.map(f => [f.id, f]))
  assert.deepEqual([by['F-1'].line, by['F-1'].citedLine, by['F-1'].lineChecked], [4, 92, true])
  assert.deepEqual([by['F-2'].line, by['F-2'].citedLine, by['F-2'].lineChecked], [5, undefined, true])
  assert.equal(by['F-3'].lineChecked, false)
  assert.equal(by['F-4'].lineChecked, false)
})
