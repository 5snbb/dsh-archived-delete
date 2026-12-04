import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { apply } from '../lib/index.js'

const DELETE = '/api-ext/archived-delete/delete'
const LIST = '/api-ext/archived-delete/list'
const HEALTH = '/api-ext/archived-delete/health'
const PROJECT = '--test-project--'

function sessionId(n) {
  return `session-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

async function seedHome(ids) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-archived-delete-'))
  const spillDir = await mkdtemp(join(tmpdir(), 'dsh-archived-delete-spill-'))
  const sessions = join(home, 'sessions', PROJECT)
  const cost = join(home, 'storages', 'cost-meter')
  await mkdir(sessions, { recursive: true })
  await mkdir(join(home, 'storages', 'session_projcache', 'sessions'), { recursive: true })
  await mkdir(join(cost, 'ledger.json.details-cache'), { recursive: true })
  for (const id of ids) {
    await mkdir(join(sessions, id), { recursive: true })
    await writeFile(join(sessions, id, 'session.v4.jsonl.zstd'), 'offline fixture\n')
    await writeFile(join(home, 'storages', 'session_projcache', 'sessions', `${id}.json`), '{}')
    await mkdir(join(home, 'attachments', id), { recursive: true })
    await writeFile(join(home, 'attachments', id, 'shot.png'), 'image')
    await writeFile(join(cost, 'ledger.json.details-cache', `${id}.json`),
      JSON.stringify({ version: 2, value: { calls: [{ sessionId: id, cost: 1 }] } }))
  }
  await writeFile(join(cost, 'ledger.json.details-cache', 'recent.json'),
    JSON.stringify({ version: 1, sessions: ids.map(id => ({ sessionId: id, at: 1 })) }))
  await writeFile(join(cost, 'ledger.json'),
    JSON.stringify({ version: 1, days: { '2026-01-01': { calls: ids.map(id => ({ sessionId: id, cost: 1 })) } } }))
  const spillLines = []
  for (const id of ids) {
    const log = join(spillDir, `${id}-stdout.log`)
    await writeFile(log, 'spilled output\n')
    spillLines.push(JSON.stringify({ path: log, bytes: 14, pid: 1, recordedAt: 1, sessionId: id }))
  }
  await writeFile(join(home, 'ops-spill-ledger.jsonl'), `${spillLines.join('\n')}\n`)
  return { home, sessions, spillDir }
}

function createWorld(home, sessions, archivedIds) {
  const archived = new Set(archivedIds)
  const workspaceMembers = new Set(archivedIds)
  const live = new Set()
  const running = new Set()
  const disposed = []
  const detached = []

  const registry = {
    get archivedSessionIds() {
      return [...archived]
    },
    async unarchiveSession(id) {
      archived.delete(id)
    },
    async unpinSession() {},
    list() {
      return [{
        sessionIds: [...workspaceMembers],
        async detachSession(id) {
          workspaceMembers.delete(id)
        },
      }]
    },
  }

  const persistence = {
    async stat(id) {
      const file = join(sessions, id, 'session.v4.jsonl.zstd')
      if (!existsSync(file)) throw new Error('session not found')
      return { location: { path: file } }
    },
  }

  const store = new Map()
  for (const id of live) store.set(id, { detach: () => detached.push(id) })

  const services = {
    sessionPersistence: persistence,
    workspaceRegistry: registry,
    sessions: { store, get: id => store.get(id) },
    agents: {
      get(id) {
        if (running.has(id)) return { status: 'running' }
        if (disposed.includes(id)) return undefined
        return {
          status: 'idle',
          ctx: {
            fiber: {
              async dispose() {
                disposed.push(id)
              },
            },
          },
        }
      },
    },
  }

  const routes = new Map()
  const ctx = {
    webServer: {
      register({ path, handler }) {
        routes.set(path, handler)
        return () => routes.delete(path)
      },
    },
    effect(factory) {
      const disposer = factory()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    get(name) {
      return services[name]
    },
  }

  return { ctx, routes, registry, persistence, archived, workspaceMembers, live, running, disposed, detached, store }
}

function makeRequest(body, { method = 'POST', host = '127.0.0.1:51234', origin } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  const request = Readable.from(chunks)
  request.method = method
  request.headers = { host }
  if (origin !== undefined) request.headers.origin = origin
  return request
}

function makeResponse() {
  const response = { status: 0, headers: {}, body: '', headersSent: false }
  response.writeHead = (status, headers = {}) => {
    response.status = status
    Object.assign(response.headers, headers)
    response.headersSent = true
  }
  response.end = (chunk) => {
    if (chunk !== undefined) response.body = String(chunk)
  }
  return response
}

async function call(routes, path, body, options) {
  const handler = routes.get(path)
  assert.equal(typeof handler, 'function', `route ${path} is registered`)
  const response = makeResponse()
  await handler(makeRequest(body, options), response)
  const payload = response.body === '' ? undefined : JSON.parse(response.body)
  return { status: response.status, headers: response.headers, payload }
}

async function setup(archivedIds, seedIds = archivedIds) {
  const { home, sessions, spillDir } = await seedHome(seedIds)
  const world = createWorld(home, sessions, archivedIds)
  apply(world.ctx)
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  return {
    ...world,
    home,
    sessions,
    spillDir,
    async cleanup() {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      await rm(home, { recursive: true, force: true })
      await rm(spillDir, { recursive: true, force: true })
    },
  }
}

test('registers the delete, list and health routes', async (t) => {
  const world = await setup([sessionId(1)])
  t.after(() => world.cleanup())
  assert.deepEqual([...world.routes.keys()].sort(), [DELETE, HEALTH, LIST].sort())
})

test('health reports the plugin name', async (t) => {
  const world = await setup([])
  t.after(() => world.cleanup())
  const { status, payload } = await call(world.routes, HEALTH, undefined, { method: 'GET' })
  assert.equal(status, 200)
  assert.equal(payload.ok, true)
  assert.equal(payload.value.plugin, 'dsh-archived-delete')
})

test('list returns the archive set and remaining directories', async (t) => {
  const world = await setup([sessionId(1), sessionId(2)])
  t.after(() => world.cleanup())
  const { status, payload } = await call(world.routes, LIST, undefined, { method: 'GET' })
  assert.equal(status, 200)
  assert.deepEqual(payload.value.archivedSessionIds, [sessionId(1), sessionId(2)])
  assert.equal(payload.value.rows.length, 2)
  assert.equal(payload.value.rows[0].dirs.length, 1)
})

test('deletes a single archived session end to end', async (t) => {
  const id = sessionId(1)
  const world = await setup([id])
  t.after(() => world.cleanup())
  const { status, payload } = await call(world.routes, DELETE, { sessionIds: [id] })
  assert.equal(status, 200)
  assert.equal(payload.ok, true)
  assert.equal(payload.value.deleted, 1)
  assert.equal(payload.value.results[0].ok, true)
  assert.equal(payload.value.results[0].files, 1)
  assert.equal(payload.value.results[0].workspaces, 1)
  assert.equal(existsSync(join(world.sessions, id)), false)
  assert.equal(existsSync(join(world.home, 'storages', 'session_projcache', 'sessions', `${id}.json`)), false)
  assert.deepEqual([...world.archived], [])
  assert.deepEqual([...world.workspaceMembers], [])
})

test('deletes a batch of archived sessions and reports each result', async (t) => {
  const ids = [sessionId(1), sessionId(2), sessionId(3)]
  const world = await setup(ids)
  t.after(() => world.cleanup())
  const { payload } = await call(world.routes, DELETE, { sessionIds: [ids[0], ids[1]] })
  assert.equal(payload.ok, true)
  assert.equal(payload.value.deleted, 2)
  assert.deepEqual(payload.value.results.map(result => result.id), [ids[0], ids[1]])
  assert.equal(existsSync(join(world.sessions, ids[0])), false)
  assert.equal(existsSync(join(world.sessions, ids[1])), false)
  assert.equal(existsSync(join(world.sessions, ids[2])), true)
  assert.deepEqual([...world.archived], [ids[2]])
})

test('deletes every archived session in one request', async (t) => {
  const ids = [sessionId(1), sessionId(2), sessionId(3), sessionId(4)]
  const world = await setup(ids)
  t.after(() => world.cleanup())
  const { payload } = await call(world.routes, DELETE, { sessionIds: ids })
  assert.equal(payload.ok, true)
  assert.equal(payload.value.deleted, 4)
  for (const id of ids) {
    assert.equal(existsSync(join(world.sessions, id)), false)
  }
  assert.deepEqual([...world.archived], [])
})

test('detaches a live session and unloads an idle agent before removing files', async (t) => {
  const id = sessionId(1)
  const world = await setup([id])
  t.after(() => world.cleanup())
  world.store.set(id, { detach: () => world.detached.push(id) })
  const { payload } = await call(world.routes, DELETE, { sessionIds: [id] })
  const [result] = payload.value.results
  assert.equal(result.ok, true)
  assert.equal(result.wasLive, true)
  assert.equal(result.detached, true)
  assert.equal(result.agentStopped, true)
  assert.deepEqual(world.detached, [id])
  assert.deepEqual(world.disposed, [id])
  assert.equal(existsSync(join(world.sessions, id)), false)
})

test('refuses a running agent and keeps the files', async (t) => {
  const id = sessionId(1)
  const world = await setup([id])
  t.after(() => world.cleanup())
  world.running.add(id)
  const { status, payload } = await call(world.routes, DELETE, { sessionIds: [id] })
  assert.equal(status, 200)
  assert.equal(payload.ok, false)
  assert.equal(payload.value.failed, 1)
  assert.equal(payload.value.results[0].error.code, 'session-running')
  assert.equal(existsSync(join(world.sessions, id)), true)
  assert.deepEqual([...world.archived], [id])
})

test('never deletes an unarchived session', async (t) => {
  const archived = sessionId(1)
  const target = sessionId(9)
  const world = await setup([archived], [archived, target])
  t.after(() => world.cleanup())
  const { payload } = await call(world.routes, DELETE, { sessionIds: [target] })
  assert.equal(payload.ok, false)
  assert.equal(payload.value.results[0].error.code, 'not-archived')
  assert.equal(existsSync(join(world.sessions, target)), true)
})

test('rejects malformed ids, empty batches and oversized batches', async (t) => {
  const world = await setup([sessionId(1)])
  t.after(() => world.cleanup())

  const bad = await call(world.routes, DELETE, { sessionIds: ['not a session id!'] })
  assert.equal(bad.status, 400)
  assert.equal(bad.payload.error.code, 'bad-session-id')

  const empty = await call(world.routes, DELETE, { sessionIds: [] })
  assert.equal(empty.status, 400)
  assert.equal(empty.payload.error.code, 'empty')

  const many = await call(world.routes, DELETE, { sessionIds: Array.from({ length: 101 }, (_, index) => sessionId(index + 1)) })
  assert.equal(many.status, 413)
  assert.equal(many.payload.error.code, 'too-many')

  const broken = await call(world.routes, DELETE, '{')
  assert.equal(broken.status, 400)
  assert.equal(broken.payload.error.code, 'bad-json')
})

test('purges cost-meter records and attachments of the deleted session', async (t) => {
  const id = sessionId(1)
  const keep = sessionId(2)
  const world = await setup([id], [id, keep])
  t.after(() => world.cleanup())
  const { payload } = await call(world.routes, DELETE, { sessionIds: [id] })
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.value.results[0].sidecars, { costMeter: 3, attachments: 1 })
  const cost = join(world.home, 'storages', 'cost-meter')
  const recent = JSON.parse(await readFile(join(cost, 'ledger.json.details-cache', 'recent.json'), 'utf8'))
  assert.deepEqual(recent.sessions.map(row => row.sessionId), [keep])
  const ledger = await readFile(join(cost, 'ledger.json'), 'utf8')
  assert.equal(ledger.includes(id), false)
  assert.equal(ledger.includes(keep), true)
  assert.equal(existsSync(join(cost, 'ledger.json.details-cache', `${id}.json`)), false)
  assert.equal(existsSync(join(cost, 'ledger.json.details-cache', `${keep}.json`)), true)
  assert.equal(existsSync(join(world.home, 'attachments', id)), false)
  assert.equal(existsSync(join(world.home, 'attachments', keep)), true)
})

test('purges the ops spill ledger line and the temp log it points at', async (t) => {
  const id = sessionId(1)
  const keep = sessionId(2)
  const world = await setup([id], [id, keep])
  t.after(() => world.cleanup())
  const { payload } = await call(world.routes, DELETE, { sessionIds: [id] })
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.value.results[0].opsSpill, { lines: 1, logs: 1 })
  const text = await readFile(join(world.home, 'ops-spill-ledger.jsonl'), 'utf8')
  assert.equal(text.includes(id), false)
  assert.equal(text.includes(keep), true)
  assert.equal(existsSync(join(world.spillDir, `${id}-stdout.log`)), false)
  assert.equal(existsSync(join(world.spillDir, `${keep}-stdout.log`)), true)
})

test('removes an emptied project directory and keeps the rest', async (t) => {
  const id = sessionId(1)
  const bulk = sessionId(2)
  const solo = sessionId(3)
  const world = await setup([id, solo], [id, bulk, solo])
  t.after(() => world.cleanup())
  const soloProject = join(world.home, 'sessions', '--solo-project--')
  await mkdir(join(soloProject, solo), { recursive: true })
  await writeFile(join(soloProject, solo, 'session.v4.jsonl.zstd'), 'fixture\n')
  const { payload } = await call(world.routes, DELETE, { sessionIds: [solo] })
  assert.equal(payload.ok, true)
  assert.equal(payload.value.results[0].projects, 1)
  assert.equal(existsSync(soloProject), false)
  assert.equal(existsSync(join(world.home, 'sessions', PROJECT)), true)
  assert.equal(existsSync(join(world.sessions, bulk)), true)
})

test('sweeps a cost-meter entry its in-memory flush wrote back', async (t) => {
  const id = sessionId(1)
  const keep = sessionId(2)
  const world = await setup([id], [id, keep])
  t.after(() => world.cleanup())
  const cost = join(world.home, 'storages', 'cost-meter')
  await call(world.routes, DELETE, { sessionIds: [id] })
  // cost-meter holds the ledger in memory and flushes it back after the delete.
  await writeFile(join(cost, 'ledger.json.details-cache', 'recent.json'),
    JSON.stringify({ version: 1, sessions: [{ sessionId: id, at: 2 }, { sessionId: keep, at: 1 }] }))
  await writeFile(join(cost, 'ledger.json'),
    JSON.stringify({ version: 1, days: { '2026-01-02': { calls: [{ sessionId: id, cost: 1 }, { sessionId: keep, cost: 1 }], sessions: [{ id, cost: 1 }, { id: keep, cost: 1 }] } } }))
  const listed = await call(world.routes, LIST, undefined, { method: 'GET' })
  assert.equal(listed.status, 200)
  assert.ok(listed.payload.value.swept >= 2)
  const recent = JSON.parse(await readFile(join(cost, 'ledger.json.details-cache', 'recent.json'), 'utf8'))
  assert.deepEqual(recent.sessions.map(row => row.sessionId), [keep])
  const ledger = await readFile(join(cost, 'ledger.json'), 'utf8')
  assert.equal(ledger.includes(id), false)
  assert.equal(ledger.includes(keep), true)
  const days = JSON.parse(ledger).days['2026-01-02']
  assert.deepEqual(days.sessions.map(row => row.id), [keep])
  // The delete also schedules a re-sweep, so a flush right after it is pruned too.
  await writeFile(join(cost, 'ledger.json.details-cache', 'recent.json'),
    JSON.stringify({ version: 1, sessions: [{ sessionId: id, at: 3 }, { sessionId: keep, at: 1 }] }))
  await new Promise(resolve => setTimeout(resolve, 1800))
  const reflushed = JSON.parse(await readFile(join(cost, 'ledger.json.details-cache', 'recent.json'), 'utf8'))
  assert.deepEqual(reflushed.sessions.map(row => row.sessionId), [keep])
})

test('enforces same-origin requests and the POST method', async (t) => {
  const id = sessionId(1)
  const world = await setup([id])
  t.after(() => world.cleanup())

  const crossOrigin = await call(world.routes, DELETE, { sessionIds: [id] }, { origin: 'https://evil.example' })
  assert.equal(crossOrigin.status, 403)
  assert.equal(crossOrigin.payload.error.code, 'forbidden')

  const desktop = await call(world.routes, DELETE, { sessionIds: [] }, { origin: 'dsh-app://app' })
  assert.equal(desktop.status, 400)

  const sameOrigin = await call(world.routes, DELETE, { sessionIds: [] }, { origin: 'http://127.0.0.1:51234' })
  assert.equal(sameOrigin.status, 400)

  const remoteHost = await call(world.routes, DELETE, { sessionIds: [id] }, { host: '10.0.0.9:51234' })
  assert.equal(remoteHost.status, 403)

  const wrongMethod = await call(world.routes, DELETE, undefined, { method: 'GET' })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.allow, 'POST')

  const listWrongMethod = await call(world.routes, LIST, undefined, { method: 'POST' })
  assert.equal(listWrongMethod.status, 405)
})
