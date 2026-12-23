import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const temp = await mkdtemp(join(tmpdir(), 'public-trade-recorder-package-'))
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
try {
  const branch = run('git', ['branch', '--show-current'], root).trim()
  assert.ok(branch, 'Expected a local Git branch')
  const [tarball] = JSON.parse(run(npm, ['pack', '--json', '--pack-destination', temp], root))
  const paths = tarball.files.map(f => f.path)
  const metadata = ['package.json', 'LICENSE', 'README.md']
  assert.ok(paths.every(path => metadata.includes(path) || path.startsWith('dist/')), paths.join('\n'))
  for (const path of [...metadata, 'dist/index.js', 'dist/index.d.ts', 'dist/cli.js']) assert.ok(paths.includes(path), path)

  for (const [source, spec] of [
    ['tarball', join(temp, tarball.filename)],
    ['git', 'git+' + pathToFileURL(root).href + '#' + branch],
  ]) {
    const cwd = join(temp, source)
    await mkdir(cwd)
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
    run(npm, ['install', '--no-audit', '--no-fund', spec], cwd)
    const bin = join(cwd, 'node_modules', '.bin', 'public-trade-recorder')
    assert.ok((await realpath(bin)).startsWith(cwd))
    const record = JSON.parse(run(bin, ['--fixture', '--exchange', 'gateio', '--format', 'jsonl', '--quiet'], cwd))
    assert.equal(record.notional, '189.0005')
    const program = `
      import assert from 'node:assert/strict'
      import { recordPublicTrades, parseTradeCsvRow, formatTradeCsvRow } from 'public-trade-recorder'
      const summary = await recordPublicTrades({ fixture: true, out: 'test.csv' })
      assert.equal(summary.written, 6)
      const row = ${JSON.stringify(record)}
      assert.deepEqual(parseTradeCsvRow(formatTradeCsvRow(row)), row)
    `
    run(process.execPath, ['--input-type=module', '-e', program], cwd)
    console.log(source + ' installation passed CLI and ESM checks')
  }
} finally {
  await rm(temp, { recursive: true, force: true })
}
