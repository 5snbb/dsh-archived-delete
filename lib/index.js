/**
 * dsh-archived-delete — host half.
 *
 * DeepSeek Harness 0.2.2 has no session.delete RPC, so this plugin provides the
 * missing server-side deletion primitive on top of the host's own services:
 *   - ctx.workspaceRegistry  archived set + workspace accounting
 *   - ctx.sessionPersistence log location / presence
 *   - ctx.sessions           live SessionStore detach (session/disposed)
 *   - ctx.agents             idle Agent teardown before files disappear
 *
 * Routes are loopback-only, same-origin guarded JSON endpoints:
 *   POST /api-ext/archived-delete/delete  { sessionIds: string[] }
 *   GET  /api-ext/archived-delete/list
 *   GET  /api-ext/archived-delete/health
 *
 * Deletion order:
 *   1. refuse anything not in the registry-global archived set (never touches
 *      an unarchived conversation);
 *   2. refuse a running Agent; unload an idle Agent's fiber;
 *   3. detach the live SessionStore entry so session/disposed retires writers;
 *   4. remove the session artifact directory (and the derived projection cache);
 *   5. verify the persistence service can no longer see the session;
 *   6. remove the archive entry and workspace accounting.
 *
 * The pipeline follows the proven approach of dsh-session-cleaner (MIT):
 * repository https://github.com/fountunt/dsh-session-cleaner
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const name = 'dsh-archived-delete'
export const inject = ['webServer']

const ROUTE_DELETE = '/api-ext/archived-delete/delete'
const ROUTE_LIST = '/api-ext/archived-delete/list'
const ROUTE_HEALTH = '/api-ext/archived-delete/health'
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_BATCH = 100
const BODY_LIMIT = 1 << 20

class RouteError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'RouteError'
    this.status = status
    this.code = code
  }
}

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function sessionsRoot() {
  return join(dshHome(), 'sessions')
}

function projectionRoot() {
  return join(dshHome(), 'storages', 'session_projcache', 'sessions')
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** A session id may travel in the raw and `session-` spellings. */
function idVariants(sessionId) {
  const variants = new Set([sessionId])
  if (sessionId.startsWith('session-')) variants.add(sessionId.slice('session-'.length))
  else variants.add(`session-${sessionId}`)
  return [...variants]
}

function isOwnSessionDir(dir, sessionId) {
  return idVariants(sessionId).includes(basename(dir))
}

function normalizeId(value) {
  return typeof value === 'string' && SESSION_ID_RE.test(value) ? value : undefined
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > BODY_LIMIT) {
        reject(new RouteError(413, 'body-too-large', 'request body is too large'))
        request.destroy()
        return
      }
      chunks.push(buffer)
    })
    request.on('end', () => {
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new RouteError(400, 'bad-json', 'request body is not valid JSON'))
      }
    })
    request.on('error', reject)
  })
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(body))
}

function loopbackAuthority(authority) {
  if (typeof authority !== 'string' || authority === '') return undefined
  try {
    const url = new URL(`http://${authority}`)
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, '')
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') return undefined
    return `${host}:${url.port || '80'}`
  } catch {
    return undefined
  }
}

/**
 * Allow same-origin browser POSTs, the Desktop host's `dsh-app://app` origin,
 * and origin-less local clients (curl / CLI); refuse everything else.
 */
function isSameOrigin(request) {
  const hostKey = loopbackAuthority(request.headers.host)
  if (hostKey === undefined) return false
  const origin = request.headers.origin
  if (origin === undefined || origin === '') return true
  try {
    const url = new URL(origin)
    if (url.protocol === 'dsh-app:') return true
    return loopbackAuthority(url.host) === hostKey
  } catch {
    return false
  }
}

async function existsDir(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Candidate artifact directories for one session: the persistence-reported
 * location first, then the backend's project-directory layout.
 */
async function artifactDirs(sessionId, persistence) {
  const dirs = new Set()
  try {
    const snapshot = await persistence?.stat?.(sessionId)
    const file = snapshot?.location?.path
    if (typeof file === 'string' && file !== '') {
      const dir = dirname(file)
      if (isOwnSessionDir(dir, sessionId)) dirs.add(dir)
    }
  } catch {
    // persistence unavailable: fall back to the directory scan
  }
  try {
    const projects = await readdir(sessionsRoot(), { withFileTypes: true })
    for (const project of projects) {
      if (!project.isDirectory()) continue
      for (const variant of idVariants(sessionId)) {
        dirs.add(join(sessionsRoot(), project.name, variant))
      }
    }
  } catch {
    // sessions root absent: the persistence location is the only candidate
  }
  return [...dirs]
}

async function removeArtifacts(sessionId, persistence) {
  let removed = 0
  const candidates = await artifactDirs(sessionId, persistence)
  for (const dir of candidates) {
    if (!isOwnSessionDir(dir, sessionId)) continue
    if (!(await existsDir(dir))) continue
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 })
    removed += 1
  }
  let caches = 0
  for (const variant of idVariants(sessionId)) {
    const file = join(projectionRoot(), `${variant}.json`)
    try {
      await rm(file, { force: true, maxRetries: 3, retryDelay: 40 })
      caches += 1
    } catch {
      // derived cache: a locked cache must not make the log deletion fail
    }
  }
  return { removed, caches }
}

async function remainingArtifactDirs(sessionId, persistence) {
  const left = []
  for (const dir of await artifactDirs(sessionId, persistence)) {
    if (isOwnSessionDir(dir, sessionId) && await existsDir(dir)) left.push(dir)
  }
  return left
}

/** Unload an idle Agent's owning fiber; refuse a running turn. */
async function stopIdleAgent(agents, sessionId) {
  const agent = agents?.get?.(sessionId)
  if (agent === undefined) return false
  if (agent.status === 'running') {
    throw new RouteError(409, 'session-running', `session "${sessionId}" is running; stop it before deleting`)
  }
  const fiber = agent.ctx?.fiber
  const unload = fiber?.dispose ?? fiber?._unload
  if (typeof unload !== 'function') {
    throw new RouteError(409, 'agent-busy', `session "${sessionId}" has an attached agent that cannot be stopped`)
  }
  await unload.call(fiber)
  return true
}

/** Remove the live SessionStore entry, emitting session/disposed. */
function detachLiveSession(sessions, sessionId) {
  const store = sessions?.store
  const entry = store?.get?.(sessionId)
  if (entry === undefined || typeof entry.detach !== 'function') return false
  entry.detach()
  return true
}

/** Remove the archive entry and every workspace accounting reference. */
async function detachRegistry(registry, sessionId) {
  if (typeof registry?.unarchiveSession !== 'function') {
    throw new RouteError(503, 'registry-unavailable', 'workspace registry does not expose unarchiveSession')
  }
  await registry.unarchiveSession(sessionId)
  if (typeof registry.unpinSession === 'function') await registry.unpinSession(sessionId)
  let workspaces = 0
  for (const workspace of registry.list?.() ?? []) {
    const ids = workspace?.sessionIds
    if (!Array.isArray(ids) || !ids.includes(sessionId)) continue
    if (typeof workspace.detachSession !== 'function') continue
    await workspace.detachSession(sessionId)
    workspaces += 1
  }
  return { workspaces }
}

async function deleteOne(ctx, sessionId) {
  const persistence = ctx.get('sessionPersistence')
  const registry = ctx.get('workspaceRegistry')
  if (persistence === undefined) {
    throw new RouteError(503, 'persistence-unavailable', 'sessionPersistence service is unavailable')
  }
  if (registry === undefined) {
    throw new RouteError(503, 'registry-unavailable', 'workspaceRegistry service is unavailable')
  }
  const archived = registry.archivedSessionIds ?? []
  if (!archived.includes(sessionId)) {
    throw new RouteError(409, 'not-archived', `session "${sessionId}" is not archived; unarchived conversations are never deleted`)
  }

  const sessions = ctx.get('sessions')
  const agents = ctx.get('agents')
  const wasLive = sessions?.get?.(sessionId) !== undefined
  const agentStopped = await stopIdleAgent(agents, sessionId)
  const detached = detachLiveSession(sessions, sessionId)
  // Let session/disposed retire the persistence writer before unlinking.
  await delay(120)

  const removed = await removeArtifacts(sessionId, persistence)
  const left = await remainingArtifactDirs(sessionId, persistence)
  if (left.length > 0) {
    throw new RouteError(409, 'files-busy', `session "${sessionId}" is still open: ${left.join(', ')}`)
  }
  const stillStored = await persistence.stat(sessionId).catch(() => undefined)
  if (stillStored !== undefined && removed.removed === 0) {
    throw new RouteError(409, 'still-stored', `session "${sessionId}" is still visible to persistence`)
  }

  const { workspaces } = await detachRegistry(registry, sessionId)
  if ((registry.archivedSessionIds ?? []).includes(sessionId)) {
    throw new RouteError(409, 'archive-busy', `session "${sessionId}" is still in the archived set`)
  }
  return {
    id: sessionId,
    ok: true,
    wasLive,
    agentStopped,
    detached,
    files: removed.removed,
    caches: removed.caches,
    workspaces,
  }
}

let deleteQueue = Promise.resolve()

function serialized(operation) {
  const run = deleteQueue.then(operation, operation)
  deleteQueue = run.then(() => undefined, () => undefined)
  return run
}

async function handleDelete(ctx, request, response) {
  if (request.method !== 'POST') {
    response.writeHead(405, { allow: 'POST' })
    response.end()
    return
  }
  if (!isSameOrigin(request)) {
    sendJson(response, 403, { ok: false, error: { code: 'forbidden', message: 'untrusted origin' } })
    return
  }
  let body
  try {
    body = await readJsonBody(request)
  } catch (error) {
    const failure = error instanceof RouteError ? error : new RouteError(400, 'bad-request', String(error?.message ?? error))
    sendJson(response, failure.status, { ok: false, error: { code: failure.code, message: failure.message } })
    return
  }
  const rawIds = Array.isArray(body?.sessionIds) ? body.sessionIds : []
  const ids = []
  for (const raw of rawIds) {
    const id = normalizeId(raw)
    if (id === undefined) {
      sendJson(response, 400, { ok: false, error: { code: 'bad-session-id', message: 'sessionIds contains an invalid id' } })
      return
    }
    if (!ids.includes(id)) ids.push(id)
  }
  if (ids.length === 0) {
    sendJson(response, 400, { ok: false, error: { code: 'empty', message: 'sessionIds must contain at least one id' } })
    return
  }
  if (ids.length > MAX_BATCH) {
    sendJson(response, 413, { ok: false, error: { code: 'too-many', message: `at most ${MAX_BATCH} sessions per request` } })
    return
  }

  const results = await serialized(async () => {
    const collected = []
    for (const id of ids) {
      try {
        collected.push(await deleteOne(ctx, id))
      } catch (error) {
        const failure = error instanceof RouteError
          ? error
          : new RouteError(500, 'delete-failed', error instanceof Error ? error.message : String(error))
        collected.push({ id, ok: false, error: { code: failure.code, message: failure.message } })
      }
    }
    return collected
  })
  const failed = results.filter(result => result.ok !== true)
  sendJson(response, 200, {
    ok: failed.length === 0,
    value: { results, deleted: results.length - failed.length, failed: failed.length },
  })
}

async function handleList(ctx, request, response) {
  if (request.method !== 'GET') {
    response.writeHead(405, { allow: 'GET' })
    response.end()
    return
  }
  const registry = ctx.get('workspaceRegistry')
  const persistence = ctx.get('sessionPersistence')
  const ids = [...(registry?.archivedSessionIds ?? [])]
  const rows = []
  for (const id of ids) {
    const dirs = await remainingArtifactDirs(id, persistence)
    rows.push({ id, dirs })
  }
  sendJson(response, 200, { ok: true, value: { archivedSessionIds: ids, rows } })
}

function handleHealth(_ctx, request, response) {
  if (request.method !== 'GET') {
    response.writeHead(405, { allow: 'GET' })
    response.end()
    return
  }
  sendJson(response, 200, { ok: true, value: { plugin: name, pid: process.pid, at: Date.now() } })
}

function route(operation) {
  return async (request, response) => {
    try {
      await operation(request, response)
    } catch (error) {
      const failure = error instanceof RouteError
        ? error
        : new RouteError(500, 'internal', error instanceof Error ? error.message : String(error))
      if (!response.headersSent) {
        sendJson(response, failure.status, { ok: false, error: { code: failure.code, message: failure.message } })
      } else {
        response.end()
      }
    }
  }
}

export function apply(ctx) {
  const webServer = ctx.webServer
  if (webServer === undefined) throw new Error('dsh-archived-delete needs the webServer service')
  ctx.effect(() => webServer.register({ kind: 'exact', path: ROUTE_DELETE, handler: route((request, response) => handleDelete(ctx, request, response)) }), 'archived-delete: delete route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: ROUTE_LIST, handler: route((request, response) => handleList(ctx, request, response)) }), 'archived-delete: list route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: ROUTE_HEALTH, handler: route((request, response) => handleHealth(ctx, request, response)) }), 'archived-delete: health route')
}
