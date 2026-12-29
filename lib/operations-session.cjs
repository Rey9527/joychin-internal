const crypto = require('node:crypto')

const callbackPath = '/api/operations-auth?action=callback'
const appPath = '/operations/'

function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

function settings(env = process.env) {
  const { OPS_APP_ORIGIN, OPS_GOOGLE_CLIENT_ID, OPS_GOOGLE_CLIENT_SECRET,
    OPS_SESSION_KEY, OPS_ALLOWED_EMAILS, OPS_READ_SHEET_ID, OPS_TEST_SHEET_ID } = env
  const key = Buffer.from(OPS_SESSION_KEY || '', 'base64')
  const allowed = new Set((OPS_ALLOWED_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean))
  if (env.VERCEL_ENV !== 'preview' || !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(OPS_APP_ORIGIN || '') ||
      !OPS_GOOGLE_CLIENT_ID || !OPS_GOOGLE_CLIENT_SECRET || key.length !== 32 || !allowed.size || !OPS_READ_SHEET_ID) {
    throw problem(503, '工作中心預覽尚未完成 Google 登入設定。')
  }
  return { origin: OPS_APP_ORIGIN, id: OPS_GOOGLE_CLIENT_ID, secret: OPS_GOOGLE_CLIENT_SECRET,
    key, allowed, readId: OPS_READ_SHEET_ID,
    testId: OPS_TEST_SHEET_ID !== OPS_READ_SHEET_ID ? OPS_TEST_SHEET_ID : undefined }
}

function seal(value, key) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  return Buffer.concat([iv, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]).toString('base64url')
}

function unseal(value, key) {
  try {
    const raw = Buffer.from(value || '', 'base64url')
    if (raw.length < 29 || raw.length > 3800) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(-16))
    const result = JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]))
    return result.exp > Date.now() ? result : null
  } catch { return null }
}

function cookie(name, value, seconds) {
  return `__Host-ops_${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`
}

function read(req, name, config) {
  const prefix = `__Host-ops_${name}=`
  const entry = String(req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(prefix))
  return unseal(entry?.slice(prefix.length), config.key)
}

function headers(res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
}

function sameOrigin(req, config) {
  if (req.headers.origin !== config.origin) throw problem(403, '只接受同一網站送出的請求。')
}

function respondError(res, error) {
  res.status(error.status || 502).json({ error: error.status ? error.message : '暫時無法連線，請稍後再試。' })
}

module.exports = { callbackPath, appPath, problem, settings, seal, cookie, read, headers, sameOrigin, respondError }
