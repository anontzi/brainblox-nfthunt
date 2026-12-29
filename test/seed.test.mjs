import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { seed } from '../server/seed.mjs'

const dir = mkdtempSync(join(tmpdir(), 'seed-'))
assert.throws(() => seed(dir, {}), /Set HUNT_SERVER_KEY/)
assert.throws(() => seed(dir, { HUNT_SERVER_KEY: 'topsecret' }), e => !e.message.includes('topsecret'))
const env = { HUNT_SERVER_KEY: '[1,2]', HUNT_CARDS: '[{"asset":"a"}]' }
seed(dir, env)
assert.deepEqual(env, {}, 'the secrets leave the environment')
assert.equal(readFileSync(join(dir, 'cards.json'), 'utf8'), '[{"asset":"a"}]')
seed(dir, { HUNT_CARDS: '[]' })
assert.equal(readFileSync(join(dir, 'cards.json'), 'utf8'), '[{"asset":"a"}]', 'a file that is there is kept')
rmSync(dir, { recursive: true })
console.log('seed: ok')
