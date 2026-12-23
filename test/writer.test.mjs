import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTradeFileWriter, formatTradeCsvHeader, formatTradeCsvRow, formatTradeJsonl } from '../dist/index.js'

const row = { timestamp: '2026-01-01T22:00:00.000Z', receivedAt: '2026-01-03T00:00:00.000Z',
  exchange: 'gateio', market: 'spot', symbol: 'BTC/USDT', instrument: 'BTC_USDT', tradeId: 'abc\r\n"123"',
  side: 'unknown', price: '1', size: '2', notional: '2' }
async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'trade-writer-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('append on missing, empty, non-empty and unterminated CSV; reject a mismatched header before writing', async t => {
  const out = join(await directory(t), 'trades.csv')
  const header = formatTradeCsvHeader(), record = formatTradeCsvRow(row)
  for (const [before, expected] of [
    [undefined, header + record], ['', header + record], [header, header + record],
    [header.trimEnd(), header + record], [header + record.trimEnd(), header + record + record],
    [header.replace('\r\n', '\n'), header.replace('\r\n', '\n') + record],
  ]) {
    if (before !== undefined) await writeFile(out, before)
    const writer = await createTradeFileWriter({ out, append: true })
    await writer.write(row)
    await writer.close()
    assert.equal(await readFile(out, 'utf8'), expected)
  }
  await writeFile(out, 'wrong,columns\n')
  await assert.rejects(createTradeFileWriter({ out, append: true }), /header mismatch/)
  assert.equal(await readFile(out, 'utf8'), 'wrong,columns\n')
})

test('row rotation resumes the last part, counting multiline CSV records', async t => {
  const dir = await directory(t)
  const opts = { outDir: dir, rotateRows: 2, format: 'both', append: true }
  for (const ids of [[1,2,3], [4,5]]) {
    const writer = await createTradeFileWriter(opts)
    await Promise.all(ids.map(n => writer.write({ ...row, tradeId: row.tradeId + n })))
    await writer.close()
    await assert.rejects(writer.write(row), /closed/)
  }
  for (const [part, ids] of [[1,[1,2]], [2,[3,4]], [3,[5]]]) {
    const stem = join(dir, 'trades.' + String(part).padStart(4, '0'))
    const records = ids.map(n => ({ ...row, tradeId: row.tradeId + n }))
    assert.equal(await readFile(stem + '.csv', 'utf8'), formatTradeCsvHeader() + records.map(formatTradeCsvRow).join(''))
    assert.equal(await readFile(stem + '.jsonl', 'utf8'), records.map(formatTradeJsonl).join(''))
  }
})

test('switches UTC trade dates and returns to a previous date without truncating', async t => {
  const dir = await directory(t)
  const writer = await createTradeFileWriter({ outDir: dir, rotateDaily: true })
  const next = { ...row, timestamp: '2026-01-02T00:00:00.000Z' }
  for (const trade of [row, next, row]) await writer.write(trade)
  await writer.close()
  assert.deepEqual((await readdir(dir)).sort(), ['trades-2026-01-01.csv', 'trades-2026-01-02.csv'])
  assert.equal(await readFile(join(dir,'trades-2026-01-01.csv'),'utf8'), formatTradeCsvHeader() + formatTradeCsvRow(row).repeat(2))
})

test('append can add JSONL to an existing CSV recording', async t => {
  const dir = await directory(t)
  const csv = await createTradeFileWriter({ outDir: dir })
  await csv.write(row)
  await csv.close()
  const paired = await createTradeFileWriter({ outDir: dir, format: 'both', append: true })
  await paired.write(row)
  await paired.close()
  assert.equal(await readFile(join(dir, 'trades.csv'), 'utf8'), formatTradeCsvHeader() + formatTradeCsvRow(row).repeat(2))
  assert.equal(await readFile(join(dir, 'trades.jsonl'), 'utf8'), formatTradeJsonl(row))
})
