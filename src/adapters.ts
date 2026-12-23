import { RestClient as Gate } from 'gateio-api'
import { SpotClient as KuSpot, FuturesClient as KuFutures, type MarketTradeDetail } from 'kucoin-api'
import { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } from 'coinbase-api'
import { SpotClient as KrakenSpot, DerivativesClient } from '@siebly/kraken-api'
import { SpotClient as HtxSpot, FuturesClient as HtxFutures } from '@siebly/htx-api'
import { RestClient as Hyperliquid } from '@siebly/hyperliquid-api'
import { Decimal } from 'decimal.js'
import { parse } from 'lossless-json'
import { epoch, normalize, type Exchange, type Listing, type Market, type Trade } from './trade.js'

export type Poll = () => Promise<Trade[]>
type Fields = Parameters<typeof normalize> extends [Listing, string, ...infer T] ? T : never

function batch<T>(listing: Listing, rows: T[], fields: (row: T) => Fields) {
  const receivedAt = new Date().toISOString()
  return rows.map(row => normalize(listing, receivedAt, ...fields(row)))
}

function letterSide(value: string, buy: string, sell: string) {
  return value === buy ? 'buy' : value === sell ? 'sell' : 'unknown'
}

function need<T>(value: T | undefined, symbol: string): T {
  if (value == null) throw new Error('No matching linear contract or spot listing for ' + symbol)
  return value
}

// The SDKs use Axios. Its response transform runs on raw text before the SDK
// unwraps the venue envelope. Keep numeric tokens as their original strings.
function network(signal: AbortSignal) {
  return { signal, timeout: 10_000, transformResponse: (raw: string) => parse(raw, null, token => token) }
}
type Network = ReturnType<typeof network>

async function gateio(listing: Listing, net: Network): Promise<Poll> {
  const perp = listing.market === 'perp'
  const client = new Gate({}, {
    ...net,
    transformRequest(data, headers) {
      if (perp) headers.set('X-Gate-Size-Decimal', '1')
      return data
    },
  })
  const instrument = listing.instrument = listing.symbol.replace('/', '_')
  if (!perp) return async () => batch(listing, await client.getSpotTrades({ currency_pair: instrument }),
    t => [epoch(t.create_time_ms), t.id, t.side, t.price, t.amount])
  if (!listing.symbol.endsWith('/USDT')) throw new Error('Gate linear perps require USDT')
  const params = { settle: 'usdt', contract: instrument } as const
  const contract = await client.getFuturesContract(params)
  return async () => batch(listing, await client.getFuturesTrades(params), t => {
    const signed = new Decimal(t.size)
    return [epoch(t.create_time_ms, 's'), t.id, signed.isNegative() ? 'sell' : 'buy',
      t.price, signed.abs().toFixed(), need(contract.quanto_multiplier, instrument)]
  })
}

async function kucoin(listing: Listing, net: Network): Promise<Poll> {
  const [base, quote] = listing.symbol.split('/')
  if (listing.market === 'spot') {
    const symbol = listing.instrument = base + '-' + quote
    const client = new KuSpot({}, net)
    return async () => batch(listing, (await client.getTradeHistories({ symbol })).data,
      t => [epoch(t.time, 'ns'), t.sequence, t.side, t.price, t.size])
  }
  const client = new KuFutures({}, net)
  const symbol = listing.instrument = (base === 'BTC' ? 'XBT' : base) + quote + 'M'
  const { data: contract } = await client.getSymbol({ symbol })
  if (contract.isInverse || contract.expireDate || contract.quoteCurrency !== quote) {
    throw new Error('Expected a linear perpetual for ' + symbol)
  }
  return async () => {
    // The SDK declares a single item, but the history endpoint returns an array.
    const { data } = await client.getMarketTrades({ symbol })
    if (!Array.isArray(data)) throw new Error('Expected KuCoin futures trade array')
    return batch(listing, data as MarketTradeDetail[], t => [epoch(t.ts, 'ns'), t.tradeId,
      t.side, t.price, t.size, need(contract.multiplier, symbol)])
  }
}

async function coinbase(listing: Listing, net: Network): Promise<Poll> {
  if (listing.market === 'spot') {
    const product_id = listing.instrument = listing.symbol.replace('/', '-')
    const client = new CBAdvancedTradeClient({}, net)
    return async () => batch(listing, (await client.getPublicMarketTrades({ product_id, limit: 100 })).trades,
      t => [new Date(t.time).toISOString(), t.trade_id, letterSide(t.side, 'SELL', 'BUY'), t.price, t.size])
  }
  const instrument_name = listing.instrument = listing.symbol.replace('/', '_') + '-PERPETUAL'
  const client = new CBAdvancedTradeGlobalClient({}, net)
  // Linear Global Derivatives amount is already in base coin, including when
  // the response also supplies its equivalent number of contracts.
  return async () => batch(listing, (await client.getLastTradesByInstrument({ instrument_name, count: 100 })).trades,
    t => [epoch(t.timestamp), t.trade_id, t.direction, t.price, t.amount])
}

async function kraken(listing: Listing, net: Network): Promise<Poll> {
  const [base, quote] = listing.symbol.split('/')
  const native = (base === 'BTC' ? 'XBT' : base) + quote
  if (listing.market === 'spot') {
    const client = new KrakenSpot({}, net)
    return async () => {
      const { result } = await client.getRecentTrades({ pair: native, count: 100 })
      const [instrument, rows] = need(Object.entries(result).find(([key]) => key !== 'last'), native)
      if (!Array.isArray(rows)) throw new Error('Expected Kraken spot trade array')
      return batch({ ...listing, instrument }, rows, ([price, size, seconds, side, , , id]) =>
        [epoch(seconds, 's'), id, letterSide(side, 'b', 's'), price, size])
    }
  }
  const client = new DerivativesClient({}, net)
  const { instruments } = await client.getInstruments()
  const contract = need(instruments.find(i => i.symbol.toUpperCase() === 'PF_' + native), native)
  const symbol = listing.instrument = contract.symbol
  return async () => batch(listing, (await client.getTradeHistory({ symbol })).history,
    t => [new Date(t.time).toISOString(), need(t.trade_id ?? t.uid, symbol), t.side, t.price,
      need(t.size, symbol), need(contract.contractSize, symbol)])
}

async function htx(listing: Listing, net: Network): Promise<Poll> {
  if (listing.market === 'spot') {
    const symbol = listing.instrument = listing.symbol.replace('/', '').toLowerCase()
    const client = new HtxSpot({}, net)
    return async () => batch(listing, (await client.getHistoryTrades({ symbol, size: 50 })).data.flatMap(g => g.data),
      t => [epoch(t.ts), t['trade-id'] ?? t.id, t.direction, t.price, t.amount])
  }
  const contract_code = listing.instrument = listing.symbol.replace('/', '-')
  const client = new HtxFutures({}, net)
  const { data } = await client.getLinearSwapContractInfo({ contract_code, business_type: 'swap' })
  const contract = need(data.find(i => i.contract_code === contract_code), contract_code)
  return async () => batch(listing,
    (await client.getLinearSwapTradeHistory({ contract_code, size: 50 })).data.flatMap(g => g.data),
    t => [epoch(t.ts), t.id, t.direction, t.price, t.amount, need(contract.contract_size, contract_code)])
}

async function hyperliquid(listing: Listing, net: Network): Promise<Poll> {
  const client = new Hyperliquid({}, net)
  const [base, quote] = listing.symbol.split('/')
  let coin = base
  if (listing.market === 'spot') {
    const meta = await client.getSpotMetadata()
    const names = new Map(meta.tokens.map(t => [t.index, t.name]))
    coin = need(meta.universe.find(p => names.get(p.tokens[0]) === base && names.get(p.tokens[1]) === quote),
      listing.symbol).name
  } else if (quote !== 'USDC') {
    throw new Error('Use BASE/USDC for Hyperliquid main perpetuals')
  }
  listing.instrument = coin
  return async () => batch(listing, await client.getRecentTrades({ coin }), t =>
    [epoch(t.time), t.tid, letterSide(t.side, 'B', 'A'), t.px, t.sz])
}

const adapters = { gateio, kucoin, coinbase, kraken, htx, hyperliquid }

export function createPoll(exchange: Exchange, market: Market, symbol: string, signal: AbortSignal): Promise<Poll> {
  return adapters[exchange]({ exchange, market, symbol, instrument: '' }, network(signal))
}
