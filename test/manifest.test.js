import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifestPath = join(root, 'package.json')

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))

test('package.json declares the DSH bundle manifest contract', async () => {
  const pkg = await readJson(manifestPath)
  assert.equal(pkg.name, 'dsh-archived-delete')
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.main, './lib/index.js')
  assert.equal(pkg.dsh.manifestVersion, 1)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.bundle.profile, 'web')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.exports['.'].default, './lib/index.js')
  assert.equal(pkg.exports['./client'].default, './client.js')
  assert.match(pkg.engines.node, />=22/)
  assert.match(pkg.engines.dsh, /^>=0\.2\.2-rc\.5 <0\.3\.0$/)
  assert.ok(pkg.keywords.includes('dsh-plugin'))
})

test('every published file exists', async () => {
  const pkg = await readJson(manifestPath)
  for (const entry of pkg.files) {
    assert.ok(existsSync(join(root, entry)), `missing published file: ${entry}`)
  }
  assert.ok(existsSync(join(root, 'README.md')))
  assert.ok(existsSync(join(root, 'README.en.md')))
  assert.ok(existsSync(join(root, 'LICENSE')))
  assert.ok(existsSync(join(root, 'cordis.patch.yml')))
})

test('the patch file is a top-level YAML array that inserts the plugin row', async () => {
  const patch = await readFile(join(root, 'cordis.patch.yml'), 'utf8')
  const lines = patch
    .split('\n')
    .map(line => line.replace(/(^|\s)#.*$/, '').trimEnd())
    .filter(line => line.trim() !== '')
  assert.ok(lines.length > 0)
  assert.ok(lines[0].trimStart().startsWith('-'), 'the first YAML entry must be a list item')
  assert.match(patch, /name:\s*'?dsh-archived-delete'?/)
  assert.match(patch, /id:\s*archived-delete/)
})

test('the client bundle registers itself with the client module loader', async () => {
  const client = await readFile(join(root, 'client.js'), 'utf8')
  assert.match(client, /window\.__ModuleLoader__\.load\(/)
  assert.match(client, /id:\s*'dsh-archived-delete'/)
  assert.match(client, /exports\.inject = \['sessions', 'workspaces', 'locale', 'slots'\]/)
  assert.match(client, /sidebar\.workspaces\.session\.row\.action/)
  assert.match(client, /sidebar\.workspaces\.session\.menu\.item/)
  assert.match(client, /shell\.overlay/)
})

test('the shipped sources carry no personal paths or credentials', async () => {
  const files = ['lib/index.js', 'client.js', 'cordis.patch.yml', 'package.json', 'README.md', 'README.en.md']
  const forbidden = [
    /[A-Za-z]:[\\/]Users[\\/][A-Za-z0-9._-]+/,
    /\/home\/[A-Za-z0-9._-]+\//,
    /ghp_[A-Za-z0-9]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/,
    /sk-[A-Za-z0-9]{20,}/,
  ]
  for (const file of files) {
    const text = await readFile(join(root, file), 'utf8')
    for (const pattern of forbidden) {
      assert.doesNotMatch(text, pattern, `${file} leaks ${pattern}`)
    }
  }
})

test('the README documents installation, uninstall and the public routes', async () => {
  const zh = await readFile(join(root, 'README.md'), 'utf8')
  const en = await readFile(join(root, 'README.en.md'), 'utf8')
  for (const text of [zh, en]) {
    assert.match(text, /dsh plugin --profile \w+ add/)
    assert.match(text, /dsh plugin --profile \w+ remove/)
    assert.match(text, /\/api-ext\/archived-delete\/delete/)
    assert.match(text, /\/api-ext\/archived-delete\/health/)
    assert.match(text, /MIT/)
  }
})
