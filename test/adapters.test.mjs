import test from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { createPoll } from '../dist/adapters.js'

axios.defaults.adapter = () => { throw new Error('Missing fixture') }

const id = '90071992547409931234'
const price = '10.123456789012345678901234'
const ms = '1797985835984'
const sec = '1797985835.984'
const ns = ms + '000123'
const iso = new Date(Number(ms)).toISOString()

// Raw response text intentionally exercises the SDK response transform. Every
// trade has the same normalized base quantity (0.25), via different wire units.
const cases = [
  ['gateio', 'spot', 'BTC/USDT', 'BTC_USDT', [
    ['/spot/trades', `[{"create_time_ms":"${ms}.123","id":"${id}","price":"${price}","amount":"0.25","side":"sell"}]`],
  ]],
  ['gateio', 'perp', 'BTC/USDT', 'BTC_USDT', [
    ['/futures/usdt/contracts/BTC_USDT', '{"quanto_multiplier":"0.1"}'],
    ['/futures/usdt/trades', `[{"create_time_ms":${sec},"id":${id},"price":"${price}","size":"-2.5"}]`],
  ]],
  ['kucoin', 'spot', 'BTC/USDT', 'BTC-USDT', [
    ['/market/histories', `{"code":"200000","data":[{"sequence":"${id}","time":${ns},"price":"${price}","size":"0.25","side":"sell"}]}`],
  ]],
  ['kucoin', 'perp', 'BTC/USDT', 'XBTUSDTM', [
    ['/contracts/XBTUSDTM', '{"code":"200000","data":{"multiplier":0.001,"quoteCurrency":"USDT","expireDate":null,"isInverse":false}}'],
    ['/trade/history', `{"code":"200000","data":[{"tradeId":"${id}","ts":${ns},"price":"${price}","size":250,"side":"sell"}]}`],
  ]],
  ['coinbase', 'spot', 'BTC/USD', 'BTC-USD', [
    ['/market/products/BTC-USD/ticker', `{"trades":[{"trade_id":"${id}","time":"${iso}","price":"${price}","size":"0.25","side":"BUY"}]}`],
  ]],
  ['coinbase', 'perp', 'BTC/USDC', 'BTC_USDC-PERPETUAL', [
    ['/api/v2', `{"jsonrpc":"2.0","id":1,"result":{"trades":[{"trade_id":"${id}","timestamp":${ms},"instrument_name":"BTC_USDC-PERPETUAL","price":${price},"amount":0.25,"contracts":2500,"direction":"sell"}],"has_more":true}}`],
  ]],
  ['kraken', 'spot', 'BTC/USD', 'XXBTZUSD', [
    ['/public/Trades', `{"error":[],"result":{"XXBTZUSD":[["${price}","0.25",${sec},"s","m","",${id}]],"last":"123"}}`],
  ]],
  ['kraken', 'perp', 'BTC/USD', 'PF_XBTUSD', [
    ['/instruments', '{"result":"success","instruments":[{"symbol":"PF_XBTUSD","contractSize":0.01}]}'],
    ['/history', `{"result":"success","history":[{"trade_id":${id},"uid":"abc","time":"${iso}","price":${price},"size":25,"side":"sell"}]}`],
  ]],
  ['htx', 'spot', 'BTC/USDT', 'btcusdt', [
    ['/market/history/trade', `{"status":"ok","data":[{"id":123,"ts":${ms},"data":[{"trade-id":${id},"id":9234,"ts":${ms},"price":${price},"amount":0.25,"direction":"sell"}]}]}`],
  ]],
  ['htx', 'perp', 'BTC/USDT', 'BTC-USDT', [
    ['/swap_contract_info', '{"status":"ok","data":[{"contract_code":"BTC-USDT","contract_size":0.01}]}'],
    ['/linear-swap-ex/market/history/trade', `{"status":"ok","data":[{"id":123,"data":[{"id":${id},"ts":${ms},"price":${price},"amount":25,"direction":"sell"}]}]}`],
  ]],
  ['hyperliquid', 'spot', 'UBTC/USDC', '@142', [
    ['/info', '{"tokens":[{"name":"USDC","index":0},{"name":"UBTC","index":197}],"universe":[{"index":142,"tokens":[197,0],"name":"@142"}]}'],
    ['/info', `[{"coin":"@142","tid":${id},"time":${ms},"px":"${price}","sz":"0.25","side":"A"}]`],
  ]],
  ['hyperliquid', 'perp', 'BTC/USDC', 'BTC', [
    ['/info', `[{"coin":"BTC","tid":${id},"time":${ms},"px":"${price}","sz":"0.25","side":"A"}]`],
  ]],
]

for (const [exchange, market, symbol, instrument, responses] of cases) {
  test(exchange + ' ' + market + ' public SDK wire contract', async t => {
    let calls = 0
    t.mock.method(axios.defaults, 'adapter', async config => {
      const [path, data] = responses[calls++]
      assert.ok(config.url.endsWith(path), config.url)
      if (exchange === 'gateio' && market === 'perp') assert.equal(config.headers.get('X-Gate-Size-Decimal'), '1')
      if (exchange === 'coinbase' && market === 'perp') {
        const rpc = JSON.parse(config.data)
        assert.equal(rpc.method, 'public/get_last_trades_by_instrument')
        assert.equal(rpc.params.instrument_name, instrument)
      }
      if (exchange === 'hyperliquid' && calls === responses.length) {
        assert.deepEqual(JSON.parse(config.data), { type: 'recentTrades', coin: instrument })
      }
      return { data, status: 200, statusText: 'OK', headers: {}, config }
    })
    const poll = await createPoll(exchange, market, symbol, new AbortController().signal)
    const start = Date.now()
    const trades = await poll()
    assert.equal(trades.length, 1)
    const { receivedAt, ...record } = trades[0]
    assert.ok(Date.parse(receivedAt) >= start && Date.parse(receivedAt) <= Date.now())
    assert.deepEqual(record, { timestamp: iso, exchange, market, symbol, instrument, tradeId: id,
      side: 'sell', price, size: '0.25', notional: '2.5308641972530864197253085' })
    assert.equal(calls, responses.length)
  })
}

test('a fast venue can reach the limit while another SDK request is in flight', { timeout: 5000 }, async t => {
  const { recordPublicTrades } = await import('../dist/index.js')
  const { mkdtemp, rm, readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'trade-inflight-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let started
  const startedKucoin = new Promise(resolve => { started = resolve })
  let cancelled = false
  t.mock.method(axios.defaults, 'adapter', async config => {
    if (config.url.endsWith('/market/histories')) {
      started()
      await new Promise(resolve => config.signal.addEventListener('abort', resolve, { once: true }))
      cancelled = true
      throw new Error('Request aborted')
    }
    await startedKucoin
    return { data: cases[0][4][0][1], status: 200, statusText: 'OK', headers: {}, config }
  })
  const out = join(dir, 'trades.jsonl')
  const result = await recordPublicTrades({ exchanges: ['kucoin','gateio'], out, maxTrades: 1 })
  assert.equal(result.written, 1)
  assert.deepEqual(result.venueErrors, {})
  assert.equal(JSON.parse(await readFile(out, 'utf8')).tradeId, id)
  assert.ok(cancelled)
})

test('wire epoch conversion remains exact near a millisecond boundary', async () => {
  const { epoch } = await import('../dist/trade.js')
  assert.equal(epoch('1797985835.9849999999999999999999999999999999', 's'), iso)
})
