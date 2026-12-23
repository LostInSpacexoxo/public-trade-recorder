import { normalize, type Exchange, type Market } from './trade.js'

export const fixtureListings = {
  gateio: { spot: ['BTC/USDT', 'BTC_USDT'], perp: ['BTC/USDT', 'BTC_USDT'] },
  kucoin: { spot: ['BTC/USDT', 'BTC-USDT'], perp: ['BTC/USDT', 'XBTUSDTM'] },
  coinbase: { spot: ['BTC/USD', 'BTC-USD'], perp: ['BTC/USDC', 'BTC_USDC-PERPETUAL'] },
  kraken: { spot: ['BTC/USD', 'XXBTZUSD'], perp: ['BTC/USD', 'PF_XBTUSD'] },
  htx: { spot: ['BTC/USDT', 'btcusdt'], perp: ['BTC/USDT', 'BTC-USDT'] },
  hyperliquid: { spot: ['UBTC/USDC', '@142'], perp: ['BTC/USDC', 'BTC'] },
} as const

export function fixturePoll(exchange: Exchange, market: Market, requested?: string) {
  const [symbol, instrument] = fixtureListings[exchange][market]
  if (requested && requested !== symbol) throw new Error('Fixture listing available for ' + symbol)
  const trade = normalize({ exchange, market, symbol, instrument }, '2026-01-01T00:00:00.100Z',
    '2026-01-01T00:00:00.000Z', '9007199254740993', 'buy', '94500.25', '0.002')
  return async () => [trade]
}
