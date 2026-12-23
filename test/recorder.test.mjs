import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { recordPublicTrades } from '../dist/index.js'

const nodeArgs = ['--import', './test/block-network.mjs', 'dist/cli.js']
function cli(...args) {
  return spawnSync(process.execPath, [...nodeArgs, ...args], { encoding: 'utf8', timeout: 5000 })
}
async function destination(t) {
  const dir = await mkdtemp(join(tmpdir(), 'trade-recorder-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return join(dir, 'trades.jsonl')
}

test('poll limit and dedupe use venue, instrument and exact ID', async t => {
  const out = await destination(t)
  const result = await recordPublicTrades({ out, fixture: true, count: 2, interval: 1000 })
  assert.equal(result.polls, 2)
  assert.equal(result.written, 6)
  assert.equal(result.duplicatesSkipped, 6)
  assert.deepEqual(result.files, [out])
  assert.equal((await readFile(out, 'utf8')).trimEnd().split('\n').length, 6)
})

test('duration interrupts a long interval; maxTrades stops inside a poll', async t => {
  const out = await destination(t)
  const start = performance.now()
  const timed = await recordPublicTrades({ out, fixture: true, duration: 100, interval: 60000 })
  assert.equal(timed.written, 6)
  assert.ok(performance.now() - start < 2000)
  assert.ok(performance.now() - start >= 75)
  const limited = await recordPublicTrades({ out, fixture: true, maxTrades: 2 })
  assert.equal(limited.written, 2)
  assert.equal(limited.polls, 1)
  assert.equal((await readFile(out, 'utf8')).trimEnd().split('\n').length, 2)
})

test('AbortSignal stops a watch and closes the file; pre-abort skips polling', async t => {
  const out = await destination(t)
  const stop = new AbortController()
  const pending = recordPublicTrades({ out, watch: true, fixture: true, signal: stop.signal })
  const timer = setTimeout(() => stop.abort(), 100)
  t.after(() => clearTimeout(timer))
  assert.equal((await pending).written, 6)
  assert.equal((await recordPublicTrades({ out, signal: stop.signal })).polls, 0)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(signal + ' ends a running CLI watch cleanly', { timeout: 5000 }, async t => {
    const child = spawn(process.execPath, [...nodeArgs, '--fixture', '--watch', '--format', 'jsonl'])
    t.after(() => { if (child.exitCode === null) child.kill('SIGKILL') })
    let stdout = '', stderr = ''
    child.stdout.on('data', chunk => {
      stdout += chunk
      if (stdout.trimEnd().split('\n').length === 6) child.kill(signal)
    })
    child.stderr.on('data', chunk => { stderr += chunk })
    assert.deepEqual(await once(child, 'close'), [0, null])
    assert.equal(JSON.parse(stderr).written, 6)
  })
}

test('CLI validates arguments and keeps stdout machine-readable', async t => {
  for (const args of [['--interval','999'], ['--rotate-rows','0'], ['--count','1x'], ['--symbol','BTC'],
    ['--format','both','--out','-'], ['--exchange','bogus'], ['--market','future'], ['--unknown']]) {
    assert.equal(cli(...args).status, 2, args.join(' '))
  }
  assert.equal(cli('--help').status, 0)
  const partial = cli('BTC/USDT', '--fixture', '--exchanges', 'gateio,hyperliquid', '--format', 'jsonl')
  assert.equal(partial.status, 1)
  assert.equal(JSON.parse(partial.stdout).exchange, 'gateio')
  assert.equal(JSON.parse(partial.stderr).venueErrors.hyperliquid.count, 1)
  const failed = cli('SOL/ABC', '--fixture', '--max-trades', '10')
  assert.equal(failed.status, 1)
  assert.equal(JSON.parse(failed.stderr).written, 0)
  const liveBlocked = cli('--exchange', 'gateio')
  assert.equal(liveBlocked.status, 1)
  assert.match(JSON.parse(liveBlocked.stderr).venueErrors.gateio.message, /network disabled/)
  const out = await destination(t)
  assert.equal(cli('--fixture', '--out', out, '--quiet').stderr, '')
  assert.equal(cli('--fixture', '--out-dir', join(out, 'child')).status, 1)
})

test('a closed stdout pipe reports a clean write error', async () => {
  const child = spawn(process.execPath, [...nodeArgs, '--fixture'])
  child.stdout.destroy()
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  assert.deepEqual(await once(child, 'close'), [1, null])
  assert.match(stderr, /EPIPE/)
  assert.doesNotMatch(stderr, /Unhandled/)
})
