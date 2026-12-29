const $ = selector => document.querySelector(selector)
const nav = $('#modules')
const search = $('#search')
const notice = $('#notice')
let active = 'tickets'
let data
let generation = 0

const stateLabels = {
  WAITING_SUPPLIER:'等供應商', PREPARING:'樣品準備中', SHIPPED_RECEIPT_UNVERIFIED:'已寄出，待確認收貨',
  RECEIVED:'已確認收貨', NEEDS_REVIEW:'待檢查', WAITING_CUSTOMER:'等客戶回覆', CLOSED:'結案'
}
const names = { tickets:'工作票', quotes:'歷史報價', test:'測試工作票' }

function node(tag, text, parent) {
  const element = document.createElement(tag)
  if (text != null) element.textContent = text
  if (parent) parent.append(element)
  return element
}

function link(parent, raw) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password) return
    const anchor = node('a', '開啟來源', parent)
    anchor.href = url.href
    anchor.target = '_blank'
    anchor.rel = 'noopener noreferrer'
  } catch {}
}

async function api(url, options) {
  const res = await fetch(url, options)
  if (res.status === 204) return null
  const body = await res.json()
  if (!res.ok) throw Object.assign(new Error(body.error || '請稍後再試。'), { status: res.status })
  return body
}

function labelField(form, title, tag, props) {
  return Object.assign(node(tag, null, node('label', title, form)), props)
}

function editTicket(parent, ticket) {
  if (ticket.status === 'CLOSED') return
  const details = node('details', null, parent)
  node('summary', '更新測試工作票', details)
  const form = node('form', null, details)
  const status = labelField(form, '狀態', 'select', {})
  const sequence = ticket.type === 'SR' ? ['PREPARING','SHIPPED_RECEIPT_UNVERIFIED','RECEIVED','CLOSED'] :
    ['WAITING_SUPPLIER','NEEDS_REVIEW','WAITING_CUSTOMER','CLOSED']
  const options = ticket.type === 'SR' ? sequence.slice(sequence.indexOf(ticket.status), sequence.indexOf(ticket.status) + 2) : sequence
  for (const state of options) node('option', stateLabels[state], status).value = state
  status.value = ticket.status
  const next = labelField(form, '下一步', 'input', { value: ticket.next_action, maxLength: 600 })
  const review = labelField(form, '追蹤日期', 'input', { type: 'date', value: ticket.next_review_on })
  const note = labelField(form, '異動說明', 'textarea', { required: true, maxLength: 1000 })
  const evidence = labelField(form, '證據網址', 'input', { type: 'url', maxLength: 500 })
  const save = node('button', '儲存測試異動', form)
  const feedback = node('p', '', form)
  feedback.setAttribute('role', 'status')
  let previous
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const input = { ticketId: ticket.ticket_id, expected: String(ticket.last_update), status: status.value,
      nextAction: next.value, reviewOn: review.value, note: note.value, evidence: evidence.value }
    const serialized = JSON.stringify(input)
    if (previous?.serialized !== serialized) previous = { serialized, requestId: crypto.randomUUID() }
    save.disabled = true
    try {
      await api('/api/operations-data?module=test', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, requestId: previous.requestId }) })
      if (active === 'test') await load('test', '已儲存異動與時間軸。')
    } catch (error) { feedback.textContent = error.message }
    finally { save.disabled = false }
  })
}

function render() {
  const results = $('#results')
  results.replaceChildren()
  if (!data) return
  const term = search.value.trim().toLowerCase()
  const count = active === 'quotes' ? renderQuotes(results, term) : renderTickets(results, term)
  if (!count) node('p', '找不到符合的資料。', results)
}

const matches = (term, ...values) => values.some(value => String(value ?? '').toLowerCase().includes(term))

function renderTickets(parent, term) {
  const tickets = data.Tickets.filter(t => (active !== 'test' || t.ticket_id.startsWith('TEST-')) &&
    matches(term, t.ticket_id, t.reference_no, t.subject, t.customer_or_counterparty, t.status, stateLabels[t.status]))
  for (const ticket of tickets) {
    const card = node('article', null, parent)
    node('h2', ticket.subject || ticket.ticket_id, card)
    node('p', [ticket.reference_no || ticket.ticket_id, ticket.customer_or_counterparty, stateLabels[ticket.status] || ticket.status].filter(Boolean).join(' · '), card)
    if (ticket.next_action) node('p', '下一步：' + ticket.next_action, card)
    if (ticket.next_review_on) node('p', '追蹤日：' + ticket.next_review_on, card)
    link(card, ticket.source_url)
    const events = data.TicketEvents.filter(e => e.ticket_id === ticket.ticket_id)
    const timeline = node('details', null, card)
    node('summary', '時間軸（' + events.length + '）', timeline)
    const list = node('ul', null, timeline)
    for (const event of [...events].reverse()) {
      const row = node('li', [event.event_at, event.summary].filter(Boolean).join(' · ') + ' ', list)
      link(row, event.source_url)
    }
    if (active === 'test') editTicket(card, ticket)
  }
  return tickets.length
}

function renderQuotes(parent, term) {
  let count = 0
  for (const quote of data.QuoteHistory) {
    const lines = data.QuoteLines.filter(l => l.quote_id === quote.quote_id)
    if (!matches(term, quote.customer, quote.printed_quote_no, quote.quote_id, quote.quote_date, quote.revision,
      ...lines.flatMap(l => [l.product, l.specifications, l.price_unit]))) continue
    count++
    const card = node('article', null, parent)
    node('h2', (quote.printed_quote_no || quote.quote_id) + ' · ' + quote.customer, card)
    node('p', [quote.quote_date, quote.revision, quote.issue_status].filter(Boolean).join(' · '), card)
    for (const line of lines) {
      node('p', [line.product, line.specifications, [line.currency || quote.currency,line.unit_price,line.price_unit]
        .filter(x => x !== '').join(' '), line.quantity_terms].filter(Boolean).join(' · '), card)
    }
    link(card, quote.source_url)
  }
  return count
}

async function load(name, success = '') {
  const run = ++generation
  active = name
  data = null
  search.value = ''
  $('#title').textContent = names[name]
  notice.textContent = '讀取中…'
  render()
  for (const button of nav.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.module === name))
  try {
    const result = await api('/api/operations-data?module=' + name)
    if (run !== generation) return
    data = result.data
    $('#account').textContent = result.email
    $('#login').hidden = true
    $('#logout').hidden = false
    nav.hidden = false
    nav.querySelector('[data-module=test]').hidden = !result.canTest
    $('#search-label').hidden = false
    notice.textContent = success || (name === 'test' ? '異動只寫入獨立測試試算表。' : '正式試算表唯讀。')
    render()
  } catch (error) {
    if (run !== generation) return
    notice.textContent = error.message
    if (error.status === 401) {
      nav.hidden = true
      $('#search-label').hidden = true
      $('#login').hidden = false
      $('#logout').hidden = true
      $('#account').textContent = ''
    }
  }
}

nav.addEventListener('click', event => {
  if (event.target.dataset.module) load(event.target.dataset.module)
})
search.addEventListener('input', render)
$('#logout').addEventListener('click', async () => {
  try {
    await api('/api/operations-auth?action=logout', { method: 'POST' })
    await load('tickets')
  } catch (error) { notice.textContent = error.message }
})
load('tickets')
