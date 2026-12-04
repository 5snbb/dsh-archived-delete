#!/usr/bin/env node
// One-off maintenance: clear leftovers of conversations the host no longer has.
// Never touches a session that still has a log directory.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sweepCostMeterOrphans, removeOpsSpill, liveSessionIds } from '../lib/index.js'

const live = await liveSessionIds()
const ledger = join(process.env.DSH_HOME ?? '', 'ops-spill-ledger.jsonl')
const stale = new Set()
try {
  for (const line of (await readFile(ledger, 'utf8')).split('\n')) {
    if (line.trim() === '') continue
    try { stale.add(JSON.parse(line).sessionId) } catch { /* keep unparsable lines */ }
  }
} catch { /* no spill ledger */ }
let lines = 0
let logs = 0
for (const id of stale) {
  if (id && !live.has(id) && !live.has(`session-${id}`)) {
    const result = await removeOpsSpill(id)
    lines += result.lines
    logs += result.logs
  }
}
const pruned = await sweepCostMeterOrphans()
console.log(JSON.stringify({ liveSessions: live.size, spillLines: lines, tempLogs: logs, costMeterEntries: pruned }))
