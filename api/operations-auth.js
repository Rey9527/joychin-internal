const crypto = require('node:crypto')
const { callbackPath, appPath, problem, settings, seal, cookie, read, headers, sameOrigin, respondError } =
  require('../lib/operations-session.cjs')

module.exports = async (req, res) => {
  headers(res)
  try {
    const config = settings()
    const action = req.query.action
    if (req.method === 'POST' && action === 'logout') {
      sameOrigin(req, config)
      res.setHeader('Set-Cookie', cookie('session', '', 0))
      return res.status(204).end()
    }
    if (req.method !== 'GET') throw problem(405, '不支援此方法。')
    const redirect = config.origin + callbackPath
    if (action === 'login') {
      const state = crypto.randomBytes(32).toString('base64url')
      const verifier = crypto.randomBytes(48).toString('base64url')
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
      const params = new URLSearchParams({ client_id: config.id, redirect_uri: redirect, response_type: 'code',
        scope: 'openid email https://www.googleapis.com/auth/spreadsheets.readonly',
        state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' })
      res.setHeader('Set-Cookie', cookie('flow', seal({ state, verifier, exp: Date.now() + 600000 }, config.key), 600))
      return res.redirect(302, 'https://accounts.google.com/o/oauth2/v2/auth?' + params)
    }
    if (action !== 'callback') throw problem(404, '找不到登入路徑。')
    const flow = read(req, 'flow', config)
    res.setHeader('Set-Cookie', cookie('flow', '', 0))
    if (!flow || flow.state !== req.query.state || typeof req.query.code !== 'string') {
      throw problem(403, 'Google 登入已失效，請重新登入。')
    }
    const reply = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
      body: new URLSearchParams({ code: req.query.code, client_id: config.id, client_secret: config.secret,
        redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: flow.verifier }) })
    if (!reply.ok) throw problem(403, 'Google 登入未完成。')
    const token = await reply.json()
    const user = await fetch('https://openidconnect.googleapis.com/v1/userinfo',
      { headers: { Authorization: 'Bearer ' + token.access_token } })
    if (!user.ok) throw problem(403, '無法驗證 Google 帳號。')
    const profile = await user.json()
    const email = String(profile.email || '').toLowerCase()
    if (profile.email_verified !== true || !config.allowed.has(email)) throw problem(403, '這個帳號沒有工作中心權限。')
    const lifetime = Math.min(Number(token.expires_in) || 0, 3600) - 60
    if (lifetime <= 0) throw problem(403, 'Google 授權已失效。')
    res.setHeader('Set-Cookie', [cookie('flow', '', 0),
      cookie('session', seal({ email, token: token.access_token, exp: Date.now() + lifetime * 1000 }, config.key), lifetime)])
    return res.redirect(303, appPath)
  } catch (error) { return respondError(res, error) }
}
