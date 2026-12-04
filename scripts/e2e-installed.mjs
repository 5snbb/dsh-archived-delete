// End-to-end check of an installed copy: temp DSH_HOME, real delete route.
// Usage: node scripts/e2e-installed.mjs [path/to/lib/index.js]
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

const TARGET = process.argv[2] ?? new URL('../lib/index.js', import.meta.url).pathname
const { apply } = await import(new URL(`file:///${TARGET.replace(/^\/+/, '')}`).href)

const PROJECT = '--e2e-project--'
const SOLO = '--e2e-solo-project--'
const id = n => `session-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DOOMED = id(1)
const SOLO_DOOMED = id(2)
const KEEP = id(3)

const home = await mkdtemp(join(tmpdir(), 'e2e-home-'))
const spillDir = await mkdtemp(join(tmpdir(), 'e2e-spill-'))
process.env.DSH_HOME = home

const sessions = join(home, 'sessions', PROJECT)
const solo = join(home, 'sessions', SOLO)
const cost = join(home, 'storages', 'cost-meter')
const cache = join(cost, 'ledger.json.details-cache')
const projcache = join(home, 'storages', 'session_projcache', 'sessions')
for (const dir of [sessions, solo, cache, projcache]) await mkdir(dir, { recursive: true })

async function seed(projectDir, sessionId) {
  await mkdir(join(projectDir, sessionId), { recursive: true })
  await writeFile(join(projectDir, sessionId, 'session.v4.jsonl.zstd'), 'x\n')
  await writeFile(join(projcache, `${sessionId}.json`), '{}')
  await mkdir(join(home, 'attachments', sessionId), { recursive: true })
  await writeFile(join(home, 'attachments', sessionId, 'a.png'), 'i')
  await writeFile(join(cache, `${sessionId}.json`), JSON.stringify({ value: { calls: [{ sessionId }] } }))
  const log = join(spillDir, `${sessionId}-stdout.log`)
  await writeFile(log, 'spill\n')
  await writeFile(join(home, 'ops-spill-ledger.jsonl'), `${JSON.stringify({ path: log, sessionId })}\n`, { flag: 'a' })
}
await seed(sessions, DOOMED)
await seed(solo, SOLO_DOOMED)
await seed(sessions, KEEP)
await writeFile(join(cache, 'recent.json'),
  JSON.stringify({ version: 1, sessions: [DOOMED, SOLO_DOOMED, KEEP].map(sessionId => ({ sessionId })) }))
await writeFile(join(cost, 'ledger.json'),
  JSON.stringify({ version: 1, days: { d: { sessions: [DOOMED, SOLO_DOOMED, KEEP].map(v => ({ id: v })) } } }))

const archived = new Set([DOOMED, SOLO_DOOMED])
const routes = new Map()
const members = new Set([DOOMED, SOLO_DOOMED, KEEP])
const services = {
  sessionPersistence: {
    async stat(sessionId) {
      for (const dir of [sessions, solo]) {
        const file = join(dir, sessionId, 'session.v4.jsonl.zstd')
        if (existsSync(file)) return { location: { path: file } }
      }
      throw new Error('session not found')
    },
  },
  workspaceRegistry: {
    get archivedSessionIds() { return [...archived] },
    async unarchiveSession(sessionId) { archived.delete(sessionId) },
    async unpinSession() {},
    list() {
      return [{ sessionIds: [...members], async detachSession(sessionId) { members.delete(sessionId) } }]
    },
  },
  sessions: { store: new Map(), get: () => undefined },
  agents: { get: () => undefined },
}
apply({
  webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } },
  effect: factory => factory(),
  get: name => services[name],
})

const response = { status: 0, headers: {}, body: '', headersSent: false }
response.writeHead = (status, headers = {}) => {
  response.status = status
  Object.assign(response.headers, headers)
  response.headersSent = true
}
response.end = chunk => { if (chunk !== undefined) response.body = String(chunk) }
const request = Readable.from([Buffer.from(JSON.stringify({ sessionIds: [DOOMED, SOLO_DOOMED] }))])
request.method = 'POST'
request.headers = { host: '127.0.0.1:1' }
await routes.get('/api-ext/archived-delete/delete')(request, response)
const payload = JSON.parse(response.body)

const recent = JSON.parse(await readFile(join(cache, 'recent.json'), 'utf8'))
const ledger = await readFile(join(cost, 'ledger.json'), 'utf8')
const spill = await readFile(join(home, 'ops-spill-ledger.jsonl'), 'utf8')
const checks = {
  httpStatus: response.status,
  ok: payload.ok,
  deleted: payload.value.deleted,
  firstResult: payload.value.results[0],
  secondResult: payload.value.results[1],
  sessionDirGone: !existsSync(join(sessions, DOOMED)),
  projcacheGone: !existsSync(join(projcache, `${DOOMED}.json`)),
  detailsCacheGone: !existsSync(join(cache, `${DOOMED}.json`)),
  attachmentGone: !existsSync(join(home, 'attachments', DOOMED)),
  tempLogGone: !existsSync(join(spillDir, `${DOOMED}-stdout.log`)),
  spillLineGone: !spill.includes(DOOMED),
  recentKeepsOnlySurvivor: recent.sessions.map(row => row.sessionId).join() === KEEP,
  ledgerHasNoDeletedId: !ledger.includes(DOOMED) && !ledger.includes(SOLO_DOOMED),
  ledgerKeepsSurvivor: ledger.includes(KEEP),
  archivedCleared: archived.size === 0,
  workspaceCleared: members.size === 1 && members.has(KEEP),
  emptiedProjectRemoved: !existsSync(solo),
  survivorProjectKept: existsSync(sessions) && existsSync(join(sessions, KEEP)),
  survivorAttachment: existsSync(join(home, 'attachments', KEEP)),
  survivorTempLog: existsSync(join(spillDir, `${KEEP}-stdout.log`)),
  survivorSpillLine: spill.includes(KEEP),
}
const failures = Object.entries(checks).filter(([key, value]) => typeof value === 'boolean' && !value).map(([key]) => key)
console.log(JSON.stringify({ target: TARGET, checks, failures }, null, 1))
await rm(home, { recursive: true, force: true })
await rm(spillDir, { recursive: true, force: true })
process.exitCode = failures.length === 0 ? 0 : 1
