import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

test('README fixture commands reproduce the bytes between the output fences', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  const examples = [...readme.matchAll(/```sh\nnpx public-trade-recorder ([^\n]+)\n```\n\n```(csv|jsonl)\n([\s\S]*?)```/g)]
  assert.deepEqual(examples.map(match => match[2]), ['csv', 'jsonl'])
  for (const [, args, , expected] of examples) {
    const bytes = execFileSync(process.execPath, ['--import', './test/block-network.mjs', 'dist/cli.js', ...args.split(' ')])
    assert.deepEqual(bytes, Buffer.from(expected))
  }
})
