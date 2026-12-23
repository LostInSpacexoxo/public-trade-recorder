import { setTimeout as sleep } from 'node:timers/promises'
import type { Poll } from './adapters.js'
import { fixturePoll } from './fixture.js'
import { exchanges, type Exchange, type Market } from './trade.js'
import { createTradeFileWriter, outputPlan, type WriterOptions } from './writer.js'

export interface RecordOptions extends WriterOptions {
  symbol?: string
  market?: Market
  exchanges?: readonly Exchange[]
  interval?: number
  count?: number
  duration?: number
  maxTrades?: number
  watch?: boolean
  fixture?: boolean
  signal?: AbortSignal
}

export interface RecordingSummary {
  polls: number
  written: number
  duplicatesSkipped: number
  perExchange: Partial<Record<Exchange, number>>
  files: readonly string[]
  venueErrors: Partial<Record<Exchange, { count: number, message: string }>>
}

export function validate(options: RecordOptions) {
  outputPlan(options)
  const venues = [...new Set(options.exchanges ?? exchanges)]
  if (!venues.length || venues.some(v => !exchanges.includes(v))) throw new Error('Expected a supported exchange')
  const market = options.market ?? 'spot'
  if (market !== 'spot' && market !== 'perp') throw new Error('Expected market spot or perp')
  const symbol = (options.symbol ?? 'BTC/USDT').toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9._-]*\/[A-Z0-9][A-Z0-9._-]*$/.test(symbol)) throw new Error('Expected symbol BASE/QUOTE')
  const interval = options.interval ?? 3000
  if (!Number.isSafeInteger(interval) || interval < 1000 || interval > 2**31 - 1) {
    throw new Error('interval must be 1000 to 2147483647 ms')
  }
  for (const [name, value] of Object.entries({ count: options.count, duration: options.duration,
    'max-trades': options.maxTrades })) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) throw new Error(name + ' must be a positive integer')
  }
  const count = options.count ?? (options.watch || options.duration || options.maxTrades ? Infinity : 1)
  return { venues, market, symbol, interval, count }
}

function errorMessage(error: unknown): string {
  if (typeof error === 'object' && error && 'message' in error && typeof error.message === 'string') return error.message
  return typeof error === 'string' ? error : 'Venue request failed'
}

class RecentTrades {
  private readonly keys = new Set<string>()
  private readonly ring: string[] = []
  private cursor = 0

  duplicate(exchange: Exchange, instrument: string, tradeId: string) {
    const key = JSON.stringify([exchange, instrument, tradeId])
    if (this.keys.has(key)) return true
    if (this.ring.length === 65536) this.keys.delete(this.ring[this.cursor])
    this.ring[this.cursor] = key
    this.cursor = (this.cursor + 1) % 65536
    this.keys.add(key)
    return false
  }
}

export async function recordPublicTrades(options: RecordOptions = {}): Promise<RecordingSummary> {
  const { venues, market, symbol, interval, count } = validate(options)
  const summary: RecordingSummary = { polls: 0, written: 0, duplicatesSkipped: 0,
    perExchange: Object.fromEntries(venues.map(v => [v, 0])), files: [], venueErrors: {} }
  if (options.signal?.aborted) return summary
  const writer = await createTradeFileWriter(options)
  const stop = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal
  const polls = new Map<Exchange, Poll>()
  const seen = new RecentTrades()
  let timer: NodeJS.Timeout | undefined
  // Node timers have a signed 32-bit delay. Re-arm longer recording deadlines.
  const deadline = Date.now() + (options.duration ?? Infinity)
  function armDeadline() {
    const remaining = deadline - Date.now()
    if (remaining <= 0) stop.abort()
    else if (remaining !== Infinity) timer = setTimeout(armDeadline, Math.min(remaining, 2**31 - 1))
  }

  async function poll(exchange: Exchange) {
    let source = polls.get(exchange)
    if (!source) {
      source = options.fixture ? fixturePoll(exchange, market, options.symbol && symbol)
        : await (await import('./adapters.js')).createPoll(exchange, market, symbol, signal)
      polls.set(exchange, source)
    }
    return source()
  }

  try {
    armDeadline()
    while (!signal.aborted && summary.polls < count) {
      summary.polls++
      let writes = Promise.resolve()
      let failures = 0
      const requests = venues.map(async exchange => {
        let trades
        try {
          trades = await poll(exchange)
        } catch (error) {
          if (!signal.aborted) {
            failures++
            summary.venueErrors[exchange] = { count: (summary.venueErrors[exchange]?.count ?? 0) + 1,
              message: errorMessage(error) }
          }
          return
        }
        // Drain each batch as it arrives. A slow venue must not hold up a file
        // write, and all venues share the same dedupe window and trade limit.
        writes = writes.then(async () => {
          for (const trade of trades) {
            if (signal.aborted) break
            if (seen.duplicate(exchange, trade.instrument, trade.tradeId)) {
              summary.duplicatesSkipped++
              continue
            }
            await writer.write(trade)
            summary.written++
            summary.perExchange[exchange]!++
            if (summary.written === options.maxTrades) stop.abort()
          }
        })
        await writes
      })
      try {
        await Promise.all(requests)
      } catch (error) {
        stop.abort()
        await Promise.allSettled(requests)
        throw error
      }
      if (summary.polls === count || signal.aborted || failures === venues.length) break
      try {
        await sleep(interval, undefined, { signal })
      } catch (error) {
        if (!signal.aborted) throw error
      }
    }
  } finally {
    clearTimeout(timer)
    stop.abort()
    await writer.close()
  }
  summary.files = writer.files
  return summary
}
