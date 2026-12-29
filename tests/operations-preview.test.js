const test = require('node:test')
const assert = require('node:assert/strict')
const { settings, seal, read } = require('../lib/operations-session.cjs')
const { tables, parse, planChange } = require('../lib/operations-sheets.cjs')

const key = Buffer.alloc(32, 1)
const env = {
  VERCEL_ENV:'preview', OPS_APP_ORIGIN:'https://joychin-preview.vercel.app', OPS_GOOGLE_CLIENT_ID:'demo',
  OPS_GOOGLE_CLIENT_SECRET:'demo', OPS_SESSION_KEY:key.toString('base64'),
  OPS_ALLOWED_EMAILS:'staff@example.test', OPS_READ_SHEET_ID:'live', OPS_TEST_SHEET_ID:'test'
}
const ticket = { ticket_id:'TEST-1', type:'SR', status:'SHIPPED_RECEIPT_UNVERIFIED', last_update:'old' }
const row = (name, record) => tables[name].map(k => record[k] ?? '')
const build = (fields={}, events=[]) => planChange({
  input:{ ticketId:'TEST-1', requestId:'10000000-0000-4000-8000-000000000001', status:'RECEIVED',
    expected:'old', nextAction:'Review', note:'Receipt confirmed', evidence:'https://example.test/evidence', ...fields },
  actor:'staff@example.test', now:'2026-01-01T00:00:00.000Z', ids:{ Tickets:0, TicketEvents:101 },
  data:{ Tickets:parse('Tickets',[tables.Tickets,row('Tickets',ticket)]),
    TicketEvents:parse('TicketEvents',[tables.TicketEvents,...events.map(e=>row('TicketEvents',e))]) }
})
test('missing credentials and production are disabled; test sheet cannot equal live', () => {
  assert.throws(()=>settings({}), { status:503 })
  assert.throws(()=>settings({ ...env, VERCEL_ENV:'production' }), { status:503 })
  assert.equal(settings({ ...env, OPS_TEST_SHEET_ID:'live' }).testId, undefined)
})
test('expired or modified cookies cannot be used', () => {
  const config = settings(env)
  const expired = seal({ exp:Date.now()-1 }, key)
  const valid = seal({ exp:Date.now()+30000, email:'staff@example.test' }, key)
  const changed = (valid[0] === 'A' ? 'B' : 'A') + valid.slice(1)
  const decode = value => read({ headers:{ cookie:'__Host-ops_session='+value } }, 'session', config)
  assert.equal(decode(expired), null)
  assert.equal(decode(changed), null)
  assert.equal(decode(valid).email, 'staff@example.test')
})
test('a competing update shares the atomic version guard; text remains literal', () => {
  const first = build({ nextAction:'=1+1' })
  const other = build({ requestId:'20000000-0000-4000-8000-000000000001' })
  assert.equal(first.requests[0].addNamedRange.namedRange.namedRangeId,
    other.requests[0].addNamedRange.namedRange.namedRangeId)
  assert.notEqual(other.eventId, first.eventId)
  assert.ok(first.requests.some(r=>r.updateCells?.rows[0].values[0].userEnteredValue.stringValue==='=1+1'))
  assert.equal(first.requests.at(-1).appendCells.sheetId,101)
  assert.deepEqual(build({nextAction:'=1+1'},[{ event_id:first.eventId }]),{ replay:true })
})
test('old revisions, real IDs, sample shortcuts and invalid evidence are rejected', () => {
  assert.throws(()=>build({expected:'stale'}),{status:409})
  assert.throws(()=>build({ticketId:'REAL-1'}),{status:400})
  assert.throws(()=>build({status:'CLOSED'}),{status:400})
  assert.throws(()=>build({evidence:''}),{status:400})
  assert.throws(()=>build({reviewOn:'2026-02-31'}),{status:400})
})
