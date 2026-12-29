// The rules of the letter hunt, without a chain.
import assert from 'node:assert/strict'
import { letterStore, ON_MAP, WORD, TTL } from '../server/letters.mjs'

const cards = [{ asset: 'card-one' }, { asset: 'card-two' }]
const s = letterStore([], cards, () => ({ x: Math.random(), z: Math.random() }))
s.refresh(0)
assert.equal(s.pieces.length, 2 * 81)
const of = (card, letter) => s.pieces.filter(p => p.card === card && p.letter === letter)
for (const [l, n] of Object.entries(ON_MAP)) assert.equal(of('card-one', l).length, n)

const x = of('card-one', 'X')[0]
assert.equal(s.canTake('alice', x, 1000), false, 'X is hidden until the other eight are held')
for (const l of 'BBRAINLO') {
  const p = of('card-one', l).find(q => !q.by)
  assert.ok(s.canTake('alice', p, 1000)); s.take('alice', p, 1000)
}
assert.equal(s.canTake('alice', of('card-one', 'B').find(p => !p.by), 1000), false, 'no third B')
assert.equal(s.canTake('alice', of('card-one', 'R').find(p => !p.by), 1000), false, 'no second R')
assert.ok(s.canTake('alice', of('card-two', 'R')[0], 1000), 'each card has its own set')
assert.ok(s.canTake('alice', x, 1000))
assert.equal(s.progress('alice')[0].count, WORD.length - 1)

s.refresh(1000 + TTL); assert.equal(s.progress('alice')[0].count, 8, 'still held at exactly two days')
s.refresh(1001 + TTL); assert.equal(s.progress('alice')[0].count, 0, 'letters go back after two days')

// three cards a day
const d = letterStore([], ['a', 'b', 'c', 'd'].map(asset => ({ asset })), () => ({ x: 0, z: 0 }))
d.refresh(0)
const r = card => d.pieces.find(p => p.card === card && p.letter === 'R' && !p.by)
for (const c of 'abc') d.take('carol', r(c), 1000)
assert.equal(d.canTake('carol', r('d'), 1000), false, 'no fourth card the same day')
assert.ok(d.canTake('carol', d.pieces.find(p => p.card === 'a' && p.letter === 'A'), 1000), 'the three cards go on')
assert.ok(d.canTake('carol', r('d'), 1000 + 24 * 3600_000), 'a new day')

cards[0].claimedBy = 'bob'
s.refresh(0)
assert.equal(s.pieces.filter(p => p.card === 'card-one').length, 0, 'a won card leaves the map')
assert.equal(s.canTake('bob', of('card-two', 'R')[0], 1000), false, 'one card per wallet')
console.log('letter rules: all checks passed')
