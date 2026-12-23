import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { exchanges, recordPublicTrades, formatTradeCsvHeader, formatTradeCsvRow } from '../dist/index.js'
import { fixtureListings } from '../dist/fixture.js'

const directory = await mkdtemp(join(tmpdir(), 'public-trade-recorder-live-'))
try {
  for (const exchange of exchanges) {
    for (const market of ['spot', 'perp']) {
      const [symbol] = fixtureListings[exchange][market]
      const out = join(directory, exchange + '-' + market)
      try {
        const summary = await recordPublicTrades({ symbol, market, exchanges: [exchange], out, format: 'both', count: 1 })
        console.log(JSON.stringify({ exchange, market, symbol, ...summary }))
        assert.deepEqual(summary.venueErrors, {})
        assert.ok(summary.written > 0, 'Expected recent trades')
        const rows = (await readFile(out + '.jsonl', 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line))
        assert.equal(rows.length, summary.written)
        assert.equal(await readFile(out + '.csv', 'utf8'), formatTradeCsvHeader() + rows.map(formatTradeCsvRow).join(''))
        const now = Date.now()
        const times = rows.map(row => Date.parse(row.timestamp))
        assert.ok(times.every(time => time >= now - 86400000 && time <= now + 60000), 'Invalid or stale trade timestamp')
        assert.ok(Math.max(...times) >= now - 3600000, 'No trade in the past hour')
      } catch (error) {
        process.exitCode = 1
        console.error(JSON.stringify({ exchange, market, symbol, error: error.message }))
      }
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true })
}
