```sh
npm install public-trade-recorder
# or run without installing:
npx public-trade-recorder --help
```

Or install from GitHub:

```sh
npm install github:LostInSpacexoxo/public-trade-recorder
```

# public-trade-recorder

Record public spot and linear perpetual trades to CSV, JSONL, or both from Node.js 22+. The CLI and ESM library poll recent trades without API keys. Each record includes the venue timestamp, local receipt time, native trade ID, taker side, and decimal strings for price, base size, and quote notional.

## Try it offline

```sh
npx public-trade-recorder --fixture --exchange gateio --format csv --quiet
```

```csv
timestamp,receivedAt,exchange,market,symbol,instrument,tradeId,side,price,size,notional
2026-01-01T00:00:00.000Z,2026-01-01T00:00:00.100Z,gateio,spot,BTC/USDT,BTC_USDT,9007199254740993,buy,94500.25,0.002,189.0005
```

```sh
npx public-trade-recorder --fixture --exchange hyperliquid --format jsonl --quiet
```

```jsonl
{"timestamp":"2026-01-01T00:00:00.000Z","receivedAt":"2026-01-01T00:00:00.100Z","exchange":"hyperliquid","market":"spot","symbol":"UBTC/USDC","instrument":"@142","tradeId":"9007199254740993","side":"buy","price":"94500.25","size":"0.002","notional":"189.0005"}
```

CSV records, including the header, end in CRLF. Each compact JSON object ends in LF. Without an explicit symbol, fixture mode uses one sample from each selected venue’s native listing. Repeated polls return the same samples so duplicate suppression is observable.

```sh
npx public-trade-recorder --fixture --out-dir recordings --format both --count 2 --interval 1000
```

## Record live trades

```sh
npx public-trade-recorder BTC/USDT --exchanges gateio,kucoin,htx --watch --out trades.csv --append
npx public-trade-recorder --symbol BTC/USDC --market perp --exchange coinbase --duration 60000 --format both --out-dir derivatives
npx public-trade-recorder UBTC/USDC --exchange hyperliquid --max-trades 100 --rotate-rows 50 --out spot.jsonl
npx public-trade-recorder --help
```

| Option | Behavior |
| --- | --- |
| `BASE/QUOTE`, `--symbol BASE/QUOTE` | Select a pair. The live default is `BTC/USDT`. |
| `--market spot\|perp` | Defaults to spot. |
| `--exchange NAME`, `--exchanges A,B` | Select venues. The default polls all six. Use the venue identifiers below. |
| `--format csv\|jsonl\|both` | Defaults to CSV. A single `--out` path ending in `.jsonl` selects JSONL unless a format is explicit. |
| `--out PATH`, `--out-dir DIR` | Single-format output defaults to stdout (`-`). A directory uses the basename `trades`. Both formats require a file prefix or directory. |
| `--append` | Append to the destination and check the CSV header. A new or empty CSV gets a header. Adding a second format starts that file with the new trades. |
| `--rotate-rows N`, `--rotate-daily` | Split into numbered parts, UTC trade dates, or both. For example, `trades.0001.csv` or `trades-2026-01-01.0001.csv`. Append resumes the last numbered part for each date. |
| `--interval MS`, `--count N` | Pause between polls (3000 ms by default, minimum 1000). Default to one poll unless a duration, trade limit, or watch is supplied. |
| `--watch`, `--duration MS`, `--max-trades N` | Run until interruption or the first selected limit. The trade limit counts unique rows written across venues. |
| `--quiet`, `--fixture`, `--help` | Suppress the stderr summary, use offline samples, or print usage. |

Each poll queries the selected venues concurrently. Each venue’s batch is written in response order as soon as the writer is available. The recorder retains the last 65,536 unique `(exchange, instrument, tradeId)` keys in memory. Restarting with `--append` starts a fresh deduplication window. Busy markets can trade through an entire recent-trades page between polls, so gaps are possible. Use one writer per destination and a fresh prefix for a new rotated archive.

The CLI closes its files on SIGINT and SIGTERM. Its JSON summary on stderr includes polls, rows written, duplicates skipped, per-exchange counts, files, and the count and latest message for each venue error. A failed venue leaves other venues recording. A poll where every venue fails ends the run. Exit status is `0` for success, `1` for a venue or write error, and `2` for malformed arguments.

## Venues and units

The recorder uses the Siebly TypeScript SDKs because they are easy to use. They provide typed request and response models, request signing for authenticated apps, and WebSocket reconnects. This recorder uses the public REST methods.

| Venue identifier | SDK on npm | SDK on GitHub | Example spot pair | Example linear perp pair |
| --- | --- | --- | --- | --- |
| `gateio` | [gateio-api](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) | BTC/USDT | BTC/USDT |
| `kucoin` | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) | BTC/USDT | BTC/USDT |
| `coinbase` | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) | BTC/USD | BTC/USDC |
| `kraken` | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) | BTC/USD | BTC/USD |
| `htx` | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) | BTC/USDT | BTC/USDT |
| `hyperliquid` | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | UBTC/USDC | BTC/USDC |

Pick a pair the venue lists. Gate uses USDT-settled futures, Coinbase uses Global Derivatives linear perpetuals, and HTX uses linear swaps. Hyperliquid spot resolves native token names to the venue’s market identifier. For Hyperliquid’s main perpetual market, the recorder uses `BASE/USDC` to identify the USDC-margined instrument and keeps the published price. [Hyperliquid contract specifications](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications)

The CSV header gives the field order. Both timestamps use ISO 8601 UTC to millisecond precision. IDs stay strings. Side is `buy`, `sell`, or `unknown` when unavailable. The recorder preserves wire numeric literals with `lossless-json`, converts contract counts to base units using venue multipliers, and computes `notional = price × size` with `decimal.js`.

## ESM library

```js
import { recordPublicTrades } from 'public-trade-recorder'

const summary = await recordPublicTrades({
  fixture: true,
  exchanges: ['gateio', 'kucoin'],
  market: 'perp',
  format: 'both',
  outDir: 'recordings/perps',
  count: 2,
  interval: 1000,
  signal: AbortSignal.timeout(10_000),
})
console.log(summary)
```

To write normalized trades yourself, pass a record to the file writer and await each write. The CSV parser accepts one complete record, including quoted multiline fields.

```js
import { readFile } from 'node:fs/promises'
import {
  createTradeFileWriter, formatTradeCsvHeader, formatTradeCsvRow,
  formatTradeJsonl, parseTradeCsvRow,
} from 'public-trade-recorder'

const lines = await readFile('recordings/perps/trades.jsonl', 'utf8')
const trade = JSON.parse(lines.split('\n')[0])
const csv = formatTradeCsvHeader() + formatTradeCsvRow(trade)
const restored = parseTradeCsvRow(csv.slice(formatTradeCsvHeader().length))
process.stdout.write(formatTradeJsonl(restored))

const writer = await createTradeFileWriter({ out: 'subset.csv', append: true })
try {
  await writer.write(restored)
} finally {
  await writer.close()
}
```

## Development

```sh
npm ci
npm run typecheck
npm run build
npm test
npm run verify:package
```

The test suite blocks outbound requests. Package verification installs from the tarball and the current committed local Git branch into temporary directories. For an explicit network check, run `npm run test:live` after building. It checks recent timestamps and matching CSV/JSONL output for the twelve listings above and removes its temporary files.

MIT licensed.
