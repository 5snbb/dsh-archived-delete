#!/usr/bin/env node
// Print the GitHub release body for the version in package.json.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const changelog = await readFile(join(root, 'CHANGELOG.md'), 'utf8')
const start = changelog.indexOf(`## [${pkg.version}]`)
if (start < 0) throw new Error(`CHANGELOG has no section for ${pkg.version}`)
const rest = changelog.slice(start)
const next = rest.indexOf('\n## [', 1)
const section = (next < 0 ? rest : rest.slice(0, next)).trim()
const tarball = `dsh-archived-delete-${pkg.version}.tgz`

const body = [
  section,
  '',
  '## Install',
  '',
  '```sh',
  `dsh plugin --profile desktop add github:5snbb/dsh-archived-delete#v${pkg.version}`,
  '```',
  '',
  `Or install the prebuilt ` + '`' + tarball + '`' + ` attached to this release:`,
  '',
  '```sh',
  `curl -LO https://github.com/5snbb/dsh-archived-delete/releases/download/v${pkg.version}/${tarball}`,
  `dsh plugin --profile desktop add ./${tarball}`,
  '```',
  '',
  'Restart DeepSeek Harness afterwards; `GET /api-ext/archived-delete/health` reports the running version as `value.version`.',
].join('\n')

process.stdout.write(JSON.stringify({ tag: `v${pkg.version}`, name: `v${pkg.version}`, body, tarball }))
