import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)
const usesDatabase = process.env.DEMO_MODE !== 'true' && Boolean(process.env.MONGODB_URI?.trim())
const cookieName = usesDatabase ? 'campus_session_db' : 'campus_session'
const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.COOKIE_SECURE === 'true',
  path: '/',
}

export function responseError(status, message) {
  return Object.assign(new Error(message), { status })
}

const sha256 = value => createHash('sha256').update(value).digest('hex')
const publicUser = ({ id, username, role }) => ({ id, username, role: role === 'admin' ? 'admin' : 'member' })

function readToken(req) {
  const cookie = req.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(`${cookieName}=`))
  const token = cookie?.slice(cookieName.length + 1)
  return /^[a-f0-9]{64}$/.test(token || '') ? token : null
}

async function hashPassword(password, salt) {
  const hash = await scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 })
  return hash.toString('hex')
}

function credentials(body = {}) {
  const username = typeof body.username === 'string' ? body.username.trim().normalize('NFKC') : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!/^[\p{L}\p{N}_.-]{2,24}$/u.test(username)) {
    throw responseError(400, '用户名须为 2–24 个字，可包含字母、数字、中文、点、下划线和短横线。')
  }
  if (password.length < 8 || password.length > 72) throw responseError(400, '密码长度须为 8–72 个字符。')
  return { username, usernameKey: username.toLowerCase(), password }
}

const reservedAdminName = (process.env.ADMIN_USERNAME || 'admin').trim().normalize('NFKC').toLowerCase()

// Only the server operator can create the first admin, by setting local environment variables.
export async function prepareAdmin(store) {
  const existing = await store.findOne('users', { role: 'admin' })
  const password = process.env.ADMIN_PASSWORD
  if (!password) return existing
  const { username, usernameKey } = credentials({ username: process.env.ADMIN_USERNAME || 'admin', password })
  if (existing) {
    if (existing.usernameKey !== usernameKey) throw new Error('数据库已有另一位站长，请使用原站长用户名。')
    return existing
  }
  if (await store.findOne('users', { usernameKey })) throw new Error('站长用户名已被普通账号使用，请改用另一个用户名。')
  const salt = randomBytes(16).toString('hex')
  return store.insert('users', { id: randomUUID(), username, usernameKey, role: 'admin', salt, passwordHash: await hashPassword(password, salt) })
}

export function mountAuth(api, store, seedDemo) {
  async function signIn(req, res, user, maxAge = 7 * 24 * 60 * 60 * 1000) {
    const oldToken = readToken(req)
    if (oldToken) await store.remove('sessions', { tokenHash: sha256(oldToken) })
    const token = randomBytes(32).toString('hex')
    await store.insert('sessions', {
      tokenHash: sha256(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + maxAge),
    })
    res.cookie(cookieName, token, { ...cookieOptions, maxAge })
    return publicUser(user)
  }

  api.use(async (req, res, next) => {
    const token = readToken(req)
    if (token) {
      req.tokenHash = sha256(token)
      const session = await store.findOne('sessions', { tokenHash: req.tokenHash })
      if (session?.expiresAt > new Date()) {
        req.user = await store.findOne('users', { id: session.userId })
      } else if (session) {
        await store.remove('sessions', { tokenHash: req.tokenHash })
      }
    }
    next()
  })

  api.get('/auth/me', (req, res) => {
    res.json({ user: req.user ? publicUser(req.user) : null })
  })

  api.post('/auth/register', async (req, res) => {
    const { username, usernameKey, password } = credentials(req.body)
    if (usernameKey === reservedAdminName) throw responseError(409, '这个用户名已保留给站长。')
    const salt = randomBytes(16).toString('hex')
    const user = { id: randomUUID(), username, usernameKey, role: 'member', salt, passwordHash: await hashPassword(password, salt) }
    try {
      await store.insert('users', user)
    } catch (error) {
      if (error.code === 11000) throw responseError(409, '用户名已被使用。')
      throw error
    }
    res.status(201).json({ user: await signIn(req, res, user) })
  })

  api.post('/auth/login', async (req, res) => {
    const { usernameKey, password } = credentials(req.body)
    const user = await store.findOne('users', { usernameKey })
    const candidate = await hashPassword(password, user?.salt || 'campus-login-fallback')
    if (!user?.passwordHash || !timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(user.passwordHash, 'hex'))) {
      throw responseError(401, '用户名或密码不正确。')
    }
    res.json({ user: await signIn(req, res, user) })
  })

  api.post('/auth/demo', async (req, res) => {
    if (store.mode !== 'demo') throw responseError(404, 'MongoDB 模式请注册或登录。')
    if (req.user) return res.json({ user: publicUser(req.user) })
    const id = randomUUID()
    const user = { id, username: '体验用户', usernameKey: `demo:${id}`, role: 'member' }
    await store.insert('users', user)
    await seedDemo(user)
    res.status(201).json({ user: await signIn(req, res, user, 2 * 60 * 60 * 1000) })
  })

  api.post('/auth/logout', async (req, res) => {
    if (req.tokenHash) await store.remove('sessions', { tokenHash: req.tokenHash })
    res.clearCookie(cookieName, cookieOptions).json({ user: null })
  })

  api.use((req, res, next) => {
    if (!req.user) return next(responseError(401, '请先登录。'))
    next()
  })
}
