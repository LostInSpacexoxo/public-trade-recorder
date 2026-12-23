import { mkdir, open, readdir, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { formatTradeCsvHeader, formatTradeCsvRow, formatTradeJsonl } from './format.js'
import type { Trade } from './trade.js'

export interface WriterOptions {
  out?: string
  outDir?: string
  format?: 'csv' | 'jsonl' | 'both'
  append?: boolean
  rotateRows?: number
  rotateDaily?: boolean
}

export interface TradeFileWriter {
  readonly files: readonly string[]
  write(trade: Trade): Promise<void>
  close(): Promise<void>
}

export function outputPlan(options: WriterOptions) {
  const { out, outDir, rotateRows } = options
  if (out !== undefined && outDir !== undefined) throw new Error('Choose one of --out and --out-dir')
  if (out === '' || outDir === '') throw new Error('Expected an output path')
  if (rotateRows !== undefined && (!Number.isSafeInteger(rotateRows) || rotateRows < 1)) {
    throw new Error('rotate-rows must be a positive integer')
  }
  const format = options.format ?? (out?.endsWith('.jsonl') ? 'jsonl' : 'csv')
  if (!['csv', 'jsonl', 'both'].includes(format)) throw new Error('Invalid format')
  const target = outDir === undefined ? out ?? '-' : join(outDir, 'trades')
  if (target === '-' && (format === 'both' || rotateRows || options.rotateDaily || options.append)) {
    throw new Error('Both formats, rotation and append require a file destination')
  }
  const formats = format === 'both' ? ['csv', 'jsonl'] as const : [format] as const
  const prefix = target.replace(/\.(?:csv|jsonl)$/, '')
  return { target, formats, prefix }
}

type Format = 'csv' | 'jsonl'
interface Output {
  path: string
  format: Format
  handle: FileHandle
  bytes: number
}

async function readAt(handle: FileHandle, size: number, position: number) {
  const buffer = Buffer.alloc(size)
  const { bytesRead } = await handle.read(buffer, 0, size, position)
  return buffer.toString('utf8', 0, bytesRead)
}

// Count logical records without loading the archive into memory. Inside a CSV
// field, the two halves of an escaped quote toggle twice, including across chunks.
async function countRows(output: Output) {
  if (!output.bytes) return 0
  let quoted = false
  let rows = 0
  let last = 0
  for await (const chunk of output.handle.createReadStream({ start: 0, autoClose: false })) {
    for (const byte of chunk) {
      if (output.format === 'csv' && byte === 34) quoted = !quoted
      if (!quoted && byte === 10) rows++
      last = byte
    }
  }
  if (quoted) throw new Error('Unclosed CSV field in ' + output.path)
  return rows + Number(last !== 10) - Number(output.format === 'csv')
}

async function inspect(output: Output, count: boolean) {
  if (!output.bytes) return { rows: 0, separator: output.format === 'csv' ? formatTradeCsvHeader() : '' }
  if (output.format === 'csv') {
    const header = formatTradeCsvHeader().trimEnd()
    const first = await readAt(output.handle, header.length + 2, 0)
    if (first !== header && !first.startsWith(header + '\n') && first !== header + '\r\n') {
      throw new Error('CSV header mismatch in ' + output.path)
    }
  }
  const last = await readAt(output.handle, 1, output.bytes - 1)
  const eol = output.format === 'csv' ? '\r\n' : '\n'
  return { rows: count ? await countRows(output) : 0, separator: last === '\n' ? '' : eol }
}

async function closeOutputs(outputs: Output[]) {
  const results = await Promise.allSettled(outputs.map(o => o.handle.close()))
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

export async function createTradeFileWriter(options: WriterOptions = {}): Promise<TradeFileWriter> {
  const { formats, prefix, target } = outputPlan(options)
  const { rotateRows, rotateDaily } = options
  const files = new Set<string>()
  const parts = new Map<string, number>()
  let active: Output[] = []
  let activeDate: string | undefined
  let rows = 0
  let closed = false
  let pending = Promise.resolve()

  function pathFor(date: string, part: number, format: Format) {
    if (!rotateDaily && !rotateRows && formats.length === 1 && options.out) return target
    return prefix + (date ? '-' + date : '') + (rotateRows ? '.' + String(part).padStart(4, '0') : '') + '.' + format
  }

  async function lastPart(date: string) {
    if (!options.append || !rotateRows) return 1
    const stem = basename(prefix) + (date ? '-' + date : '') + '.'
    let part = 1
    for (const name of await readdir(dirname(prefix))) {
      if (!name.startsWith(stem)) continue
      const match = /^(\d{4,})\.(csv|jsonl)$/.exec(name.slice(stem.length))
      if (match && formats.some(f => f === match[2])) part = Math.max(part, Number(match[1]))
    }
    return part
  }

  async function select(date: string, part: number) {
    await closeOutputs(active)
    active = []
    try {
      for (const format of formats) {
        const path = pathFor(date, part, format)
        const handle = await open(path, 'a+')
        const output = { handle, format, path, bytes: 0 }
        active.push(output)
        output.bytes = (await handle.stat()).size
      }
      const append = options.append || files.has(active[0].path)
      const states = await Promise.all(active.map(o => append
        ? inspect(o, Boolean(rotateRows))
        : { rows: 0, separator: o.format === 'csv' ? formatTradeCsvHeader() : '' }))
      // A caller can add a second format to an existing archive. Start
      // rotating when the fuller part reaches its limit.
      rows = Math.max(...states.map(state => state.rows))
      for (const [i, output] of active.entries()) {
        if (!append) {
          await output.handle.truncate(0)
          output.bytes = 0
        }
        const { separator } = states[i]
        if (separator) {
          await output.handle.writeFile(separator)
          output.bytes += Buffer.byteLength(separator)
        }
        files.add(output.path)
      }
      parts.set(date, part)
      activeDate = date
    } catch (error) {
      await closeOutputs(active)
      active = []
      throw error
    }
  }

  function stdout(text: string) {
    return new Promise<void>((resolve, reject) => {
      // A broken pipe both fails the callback and emits an error on the stream.
      process.stdout.once('error', reject)
      process.stdout.write(text, error => {
        if (error) {
          reject(error)
          setImmediate(() => process.stdout.off('error', reject))
        } else {
          process.stdout.off('error', reject)
          resolve()
        }
      })
    })
  }

  if (target === '-') {
    if (formats[0] === 'csv') await stdout(formatTradeCsvHeader())
  } else {
    await mkdir(dirname(target), { recursive: true })
    if (!rotateDaily) await select('', await lastPart(''))
  }

  async function write(trade: Trade) {
    const encode = (format: Format) => format === 'csv' ? formatTradeCsvRow(trade) : formatTradeJsonl(trade)
    if (target === '-') return stdout(encode(formats[0]))
    const date = rotateDaily ? new Date(trade.timestamp).toISOString().slice(0, 10) : ''
    if (date !== activeDate) await select(date, parts.get(date) ?? await lastPart(date))
    if (rotateRows && rows >= rotateRows) await select(date, parts.get(date)! + 1)
    const lengths: number[] = []
    try {
      for (const output of active) {
        const text = encode(output.format)
        await output.handle.writeFile(text)
        lengths.push(Buffer.byteLength(text))
      }
    } catch (error) {
      // Restore the last complete record in both files after a partial write.
      await Promise.all(active.map(o => o.handle.truncate(o.bytes)))
      throw error
    }
    active.forEach((output, i) => { output.bytes += lengths[i] })
    rows++
  }

  let closing: Promise<void> | undefined
  return {
    get files() { return [...files] },
    write(trade) {
      if (closed) return Promise.reject(new Error('Writer is closed'))
      pending = pending.then(() => write(trade))
      return pending
    },
    close() {
      closed = true
      return closing ??= pending.finally(() => closeOutputs(active))
    },
  }
}
