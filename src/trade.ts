import { Decimal } from 'decimal.js'

export const exchanges = ['gateio', 'kucoin', 'coinbase', 'kraken', 'htx', 'hyperliquid'] as const
export type Exchange = typeof exchanges[number]
export type Market = 'spot' | 'perp'
export type Side = 'buy' | 'sell' | 'unknown'

export interface Trade {
  timestamp: string
  receivedAt: string
  exchange: Exchange
  market: Market
  symbol: string
  instrument: string
  tradeId: string
  side: Side
  price: string
  size: string
  notional: string
}

export type Listing = Pick<Trade, 'exchange' | 'market' | 'symbol' | 'instrument'>
type Numeric = string | number

export function epoch(value: Numeric, unit: 's' | 'ms' | 'ns' = 'ms'): string {
  const scale = { s: 1000, ms: 1, ns: '0.000001' }[unit]
  const milliseconds = new Decimal(value).times(scale).trunc().toNumber()
  return new Date(milliseconds).toISOString()
}

export function normalize(listing: Listing, receivedAt: string, timestamp: string,
  tradeId: Numeric, direction: string | undefined, price: Numeric, quantity: Numeric,
  multiplier: Numeric = '1'): Trade {
  if (tradeId == null || String(tradeId) === '') throw new Error('Missing trade ID')
  const values = [price, quantity, multiplier].map(value => new Decimal(value))
  if (values.some(value => !value.isFinite() || value.lte(0))) throw new Error('Invalid price or size')
  // A product needs at most the sum of its factors' significant digits.
  const Exact = Decimal.clone({ precision: values.reduce((n, value) => n + value.sd(), 0) })
  const size = new Exact(quantity).times(multiplier)
  const side = direction?.toLowerCase()
  return {
    timestamp, receivedAt, ...listing, tradeId: String(tradeId),
    side: side === 'buy' || side === 'sell' ? side : 'unknown',
    price: values[0].toFixed(), size: size.toFixed(), notional: size.times(price).toFixed(),
  }
}
