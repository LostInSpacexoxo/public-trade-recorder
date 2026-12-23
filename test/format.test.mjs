import test from 'node:test'
import assert from 'node:assert/strict'
import { formatTradeCsvHeader, formatTradeCsvRow, parseTradeCsvRow, formatTradeJsonl } from '../dist/index.js'

export const sample = {
  timestamp: '2026-01-02T03:04:05.000Z', receivedAt: '2026-01-02T03:04:05.123Z',
  exchange: 'gateio', market: 'spot', symbol: 'BTC/USDT', instrument: 'BTC_USDT',
  tradeId: 'a,"b"\r\nc', side: 'sell', price: '1.23', size: '2', notional: '2.46',
}

test('RFC 4180 records preserve quotes, commas, CR and LF', () => {
  assert.equal(formatTradeCsvHeader(), Object.keys(sample).join(',') + '\r\n')
  const row = formatTradeCsvRow(sample)
  assert.ok(row.includes(',"a,""b""\r\nc",'))
  assert.ok(row.endsWith('\r\n'))
  assert.deepEqual(parseTradeCsvRow(row), sample)
  assert.deepEqual(parseTradeCsvRow(row.slice(0, -2)), sample)
  for (const bad of [row + row, row.replace('"a,', 'a,'), row.replace('",sell', '"x,sell'), 'short']) {
    assert.throws(() => parseTradeCsvRow(bad))
  }
  assert.equal(formatTradeJsonl(sample), JSON.stringify(sample) + '\n')
})
