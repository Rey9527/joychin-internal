const { problem, settings, read, headers, sameOrigin, respondError } = require('../lib/operations-session.cjs')
const { readTables, previewRows, writeTestTicket } = require('../lib/operations-sheets.cjs')

const modules = {
  tickets: ['Tickets', 'TicketEvents'],
  quotes: ['QuoteHistory', 'QuoteLines']
}

async function writerToken() {
  const raw = process.env.OPS_TEST_WRITER_JSON
  if (!raw) throw problem(503, '測試表寫入尚未設定。')
  const { JWT } = require('google-auth-library')
  const { client_email, private_key } = JSON.parse(raw)
  if (!client_email?.endsWith('.iam.gserviceaccount.com') || !private_key) {
    throw problem(503, '測試表寫入設定不完整。')
  }
  const account = new JWT({ email: client_email, key: private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'] })
  const { token } = await account.getAccessToken()
  if (!token) throw problem(503, '測試表寫入授權失敗。')
  return token
}

module.exports = async (req, res) => {
  headers(res)
  try {
    const config = settings()
    const session = read(req, 'session', config)
    if (!session || !config.allowed.has(session.email)) throw problem(401, '請使用公司 Google 帳號登入。')
    const canTest = Boolean(config.testId && process.env.OPS_TEST_WRITER_JSON)
    if (req.method === 'POST') {
      sameOrigin(req, config)
      if (!canTest || req.query.module !== 'test') throw problem(403, '寫入功能僅限獨立測試表。')
      if (!String(req.headers['content-type']).startsWith('application/json')) throw problem(415, '請使用 JSON。')
      return res.status(200).json(await writeTestTicket(config, await writerToken(), session.email, req.body))
    }
    if (req.method !== 'GET') throw problem(405, '不支援此方法。')
    const name = req.query.module || 'tickets'
    const isTest = name === 'test'
    const names = isTest ? modules.tickets : Object.hasOwn(modules, name) ? modules[name] : null
    if (!names || (isTest && !canTest)) throw problem(404, '此功能未開放。')
    const data = await readTables(isTest ? config.testId : config.readId, session.token, names)
    return res.status(200).json({ email: session.email, canTest, data: previewRows(data) })
  } catch (error) { return respondError(res, error) }
}
