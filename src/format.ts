import type { Trade } from './trade.js'

const columns = ['timestamp', 'receivedAt', 'exchange', 'market', 'symbol', 'instrument',
  'tradeId', 'side', 'price', 'size', 'notional'] as const satisfies readonly (keyof Trade)[]

export function formatTradeCsvHeader(): string {
  return columns.join(',') + '\r\n'
}

export function formatTradeCsvRow(trade: Trade): string {
  return columns.map(key => {
    const value = trade[key]
    return /[,"\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
  }).join(',') + '\r\n'
}

export function formatTradeJsonl(trade: Trade): string {
  return JSON.stringify(trade, columns.slice()) + '\n'
}

export function parseTradeCsvRow(row: string): Trade {
  const input = row.replace(/\r?\n$/, '')
  const fields: string[] = []
  // Match a whole field, including its delimiter, to reject stray quotes and extra records.
  const field = /(?:"((?:[^"]|"")*)"|([^,"\r\n]*))(,|$)/y
  for (;;) {
    const match = field.exec(input)
    if (!match) throw new Error('Malformed CSV field')
    fields.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'))
    if (!match[3]) break
  }
  if (fields.length !== columns.length || field.lastIndex !== input.length) throw new Error('Malformed trade row')
  return Object.fromEntries(columns.map((key, index) => [key, fields[index]])) as unknown as Trade
}
