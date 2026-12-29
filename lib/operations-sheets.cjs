const { createHash } = require('node:crypto')
const { problem } = require('./operations-session.cjs')

const tables = {
  Tickets: ['ticket_id','reference_no','type','subject','customer_or_counterparty','status','last_update','next_action','next_review_on','source_url'],
  TicketEvents: ['event_id','ticket_id','event_at','event_type','summary','source_url'],
  QuoteHistory: ['quote_id','printed_quote_no','revision','customer','quote_date','valid_until','currency','payment_terms','source_url','issue_status'],
  QuoteLines: ['line_id','quote_id','product','specifications','unit_price','currency','price_unit','quantity','quantity_unit','quantity_terms','source_url']
}
const sampleStates = ['PREPARING','SHIPPED_RECEIPT_UNVERIFIED','RECEIVED','CLOSED']
const inquiryStates = ['WAITING_SUPPLIER','NEEDS_REVIEW','WAITING_CUSTOMER','CLOSED']
const digest = value => createHash('sha256').update(value).digest('hex')
const cell = value => ({ userEnteredValue: { stringValue: String(value ?? '') } })

function parse(name, values) {
  const [headers = [], ...rows] = values || []
  if (new Set(headers).size !== headers.length || tables[name].some(k => !headers.includes(k))) {
    throw problem(502, '試算表欄位與預覽版不相容。')
  }
  if (rows.length >= 1000) throw problem(409, '預覽資料已超過讀取範圍。')
  return { headers, rows: rows.map((row, index) => ({ index: index + 1, values: Object.fromEntries(
    headers.map((key, i) => [key, row[i] ?? ''])) })).filter(row => row.values[headers[0]]) }
}

async function sheetsRequest(id, token, suffix, init = {}) {
  const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(id) + suffix,
    { ...init, headers: { Authorization: 'Bearer ' + token, ...init.headers } })
  if (!r.ok) throw problem(r.status === 401 ? 401 : r.status === 403 ? 403 : r.status === 429 ? 429 : 502,
    r.status === 401 ? '登入已過期。' : r.status === 403 ? '這個帳號無法存取試算表。' :
      r.status === 429 ? 'Google Sheets 目前流量過高，請稍後重試。' : 'Google Sheets 沒有確認操作結果。')
  return r.json()
}

async function readTables(id, token, names) {
  const q = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' })
  for (const name of names) q.append('ranges', name + (name === 'Tickets' ? '!A:Z' : '!A:T'))
  const data = await sheetsRequest(id, token, '/values:batchGet?' + q)
  if (data.valueRanges?.length !== names.length) throw problem(502, '試算表回應不完整。')
  return Object.fromEntries(names.map((name, i) => [name, parse(name, data.valueRanges[i].values)]))
}

function previewRows(data) {
  return Object.fromEntries(Object.entries(data).map(([name, table]) => [name, table.rows.map(({ values }) =>
    Object.fromEntries(tables[name].map(key => [key, values[key]])))]))
}

function clean(value, limit, required = false) {
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) {
    throw problem(400, '請確認必填欄位與文字長度。')
  }
  return value.trim()
}

function planChange({ input, actor, data, ids, now }) {
  if (!input || typeof input !== 'object') throw problem(400, '無效請求。')
  const ticketId = clean(input.ticketId, 90, true)
  const requestId = clean(input.requestId, 36, true)
  if (!/^TEST-[A-Za-z0-9_-]+$/.test(ticketId) || !/^[a-f0-9-]{36}$/.test(requestId)) {
    throw problem(400, '預覽寫入只允許測試工作票。')
  }
  const state = clean(input.status, 40, true)
  const expected = clean(input.expected, 64, true)
  const next = clean(input.nextAction ?? '', 600)
  const review = clean(input.reviewOn ?? '', 10)
  const note = clean(input.note ?? '', 1000, true)
  const evidence = clean(input.evidence ?? '', 500)
  if (review && (!/^\d{4}-\d{2}-\d{2}$/.test(review) || !Number.isFinite(Date.parse(review)) ||
    new Date(review).toISOString().slice(0,10) !== review)) throw problem(400, '追蹤日期無效。')
  if (evidence) {
    let url
    try { url = new URL(evidence) } catch {}
    if (url?.protocol !== 'https:' || url.username || url.password) throw problem(400, '證據須使用 HTTPS 連結。')
  }
  const eventId = 'preview:' + digest(JSON.stringify([actor,ticketId,requestId,state,expected,next,review,note,evidence]))
  if (data.TicketEvents.rows.some(r => r.values.event_id === eventId)) return { replay: true }
  const matches = data.Tickets.rows.filter(r => r.values.ticket_id === ticketId)
  if (matches.length !== 1) throw problem(404, '找不到唯一測試工作票。')
  const ticket = matches[0], old = ticket.values
  if (String(old.last_update) !== expected) throw problem(409, '工作票已變更，請重新整理。')
  const states = old.type === 'SR' ? sampleStates : inquiryStates
  if (!states.includes(state) || old.status === 'CLOSED') throw problem(400, '此狀態不可使用。')
  if (old.type === 'SR' && state !== old.status && states.indexOf(state) !== states.indexOf(old.status) + 1) {
    throw problem(400, '樣品須依序記錄準備、寄出、收貨與結案。')
  }
  if ((state === 'CLOSED' || (old.type === 'SR' && state === 'RECEIVED' && old.status !== state)) && !evidence) {
    throw problem(400, '確認收貨或結案時須提供證據連結。')
  }
  if (state !== 'CLOSED' && !next) throw problem(400, '請填下一步行動。')
  const updated = { status: state, last_update: now, next_action: next, next_review_on: review }
  const event = { event_id: eventId, ticket_id: ticketId, event_at: now, event_type: 'PREVIEW_STATUS_UPDATE',
    summary: old.status + ' → ' + state + ' | ' + note + ' | ' + actor, source_url: evidence }
  const marker = 'OPS_' + digest(JSON.stringify([ticketId, expected]))
  const range = { sheetId: ids.Tickets, startRowIndex: ticket.index, endRowIndex: ticket.index + 1,
    startColumnIndex: 0, endColumnIndex: 1 }
  return { eventId, requests: [
    { addNamedRange: { namedRange: { namedRangeId: marker, name: marker, range } } },
    ...Object.entries(updated).map(([key, value]) => ({ updateCells: {
      start: { sheetId: ids.Tickets, rowIndex: ticket.index, columnIndex: data.Tickets.headers.indexOf(key) },
      rows: [{ values: [cell(value)] }], fields: 'userEnteredValue' } })),
    { appendCells: { sheetId: ids.TicketEvents,
      rows: [{ values: data.TicketEvents.headers.map(key => cell(event[key])) }], fields: 'userEnteredValue' } }
  ] }
}

async function writeTestTicket(config, token, actor, input) {
  const id = config.testId
  const specs = await sheetsRequest(id, token, '?fields=properties(title),sheets(properties(sheetId,title))')
  if (!specs.properties?.title?.startsWith('Joy Chin TEST')) throw problem(403, '只允許寫入標記為 Joy Chin TEST 的試算表。')
  const ids = Object.fromEntries(specs.sheets.map(({ properties }) => [properties.title, properties.sheetId]))
  if (!Number.isInteger(ids.Tickets) || !Number.isInteger(ids.TicketEvents)) throw problem(502, '測試表結構不完整。')
  const names = ['Tickets', 'TicketEvents']
  const data = await readTables(id, token, names)
  const plan = planChange({ input, actor, data, ids, now: new Date().toISOString() })
  if (plan.replay) return { saved: true, replay: true }
  try {
    await sheetsRequest(id, token, ':batchUpdate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: plan.requests }) })
    return { saved: true }
  } catch (error) {
    const latest = await readTables(id, token, names)
    if (latest.TicketEvents.rows.some(r => r.values.event_id === plan.eventId)) return { saved: true, replay: true }
    if (String(latest.Tickets.rows.find(r => r.values.ticket_id === input.ticketId)?.values.last_update) !== input.expected) {
      throw problem(409, '工作票已變更，請重新整理。')
    }
    throw error
  }
}

module.exports = { tables, parse, readTables, previewRows, planChange, writeTestTicket }
