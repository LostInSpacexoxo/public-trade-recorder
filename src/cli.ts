#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { recordPublicTrades, validate, type RecordOptions } from './recorder.js'
import { exchanges, type Exchange } from './trade.js'

const help = `Usage: public-trade-recorder [BASE/QUOTE] [options]

  --symbol BASE/QUOTE          Trading pair (default BTC/USDT)
  --market spot|perp           Market (default spot)
  --exchange NAME              One venue
  --exchanges A,B              Venues (default ${exchanges.join(',')})
  --format csv|jsonl|both      Output format (default csv, .jsonl inferred)
  --out PATH                   File, prefix for both formats, or - for stdout
  --out-dir DIR                Write trades.csv and/or trades.jsonl in DIR
  --append                     Append after validating the existing CSV header
  --rotate-rows N              Start a new numbered part after N rows
  --rotate-daily               Partition by UTC trade date
  --interval MS                Pause between polls (default 3000, minimum 1000)
  --count N                    Poll limit (default 1 unless another limit or --watch)
  --watch                      Continue polling until interrupted or a limit
  --duration MS                Stop after elapsed milliseconds
  --max-trades N               Stop after N unique written trades
  --fixture                    Use deterministic offline samples
  --quiet                      Suppress the recording summary on stderr
  --help                       Show this help
`

function integer(value: string | undefined, flag: string) {
  if (value === undefined) return undefined
  if (!/^\d+$/.test(value)) throw new Error('Expected an integer for --' + flag)
  return Number(value)
}

function argumentsFor(argv: string[]) {
  const string = { type: 'string' } as const
  const boolean = { type: 'boolean' } as const
  const { values: v, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    symbol: string, market: string, exchange: string, exchanges: string, format: string, out: string,
    'out-dir': string, append: boolean, 'rotate-rows': string, 'rotate-daily': boolean,
    interval: string, count: string, duration: string, 'max-trades': string, watch: boolean,
    fixture: boolean, quiet: boolean, help: boolean,
  } })
  if (positionals.length > 1 || (positionals.length && v.symbol !== undefined)) throw new Error('Specify one symbol')
  if (v.exchange !== undefined && v.exchanges !== undefined) throw new Error('Choose --exchange or --exchanges')
  const venues = v.exchange === undefined ? v.exchanges?.split(',') : [v.exchange]
  const options: RecordOptions = {
    symbol: v.symbol ?? positionals[0], market: v.market as RecordOptions['market'],
    exchanges: venues?.map(s => s.trim().toLowerCase() as Exchange), format: v.format as RecordOptions['format'],
    out: v.out, outDir: v['out-dir'], append: v.append, rotateDaily: v['rotate-daily'],
    rotateRows: integer(v['rotate-rows'], 'rotate-rows'), interval: integer(v.interval, 'interval'),
    count: integer(v.count, 'count'), duration: integer(v.duration, 'duration'),
    maxTrades: integer(v['max-trades'], 'max-trades'), watch: v.watch, fixture: v.fixture,
  }
  validate(options)
  return { options, quiet: v.quiet, help: v.help }
}

async function main() {
  let args
  try {
    args = argumentsFor(process.argv.slice(2))
  } catch (error) {
    console.error((error as Error).message)
    return 2
  }
  if (args.help) {
    process.stdout.write(help)
    return 0
  }
  const stop = new AbortController()
  const interrupt = () => stop.abort()
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  try {
    const result = await recordPublicTrades({ ...args.options, signal: stop.signal })
    if (!args.quiet) console.error(JSON.stringify(result))
    return Object.keys(result.venueErrors).length ? 1 : 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

process.exitCode = await main()
