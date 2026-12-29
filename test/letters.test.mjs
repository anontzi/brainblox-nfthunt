// The rules of the letter hunt, without a chain.
import assert from 'node:assert/strict'
import { letterStore, ON_MAP, WORD, releaseTimes, X_FROM, X_TO, X_GAP } from '../server/letters.mjs'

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

s.refresh(30 * 24 * 3600_000); assert.equal(s.progress('alice')[0].count, 8, 'letters are kept until the hunt ends')

// the X letters come out one by one at uneven times
const end = 100 * 24 * 3600_000, many = Array.from({ length: 20 }, (_, i) => ({ asset: 'n' + i }))
const t = letterStore([], many, () => ({ x: 0, z: 0 }), () => {}, { endsAt: end })
t.refresh()
const times = t.pieces.filter(p => p.letter === 'X').map(p => p.from).sort((a, b) => a - b)
assert.equal(times.length, 20)
assert.ok(times[0] >= end - X_FROM + X_GAP[0] && times.at(-1) <= end - X_TO, 'all inside the window')
const gaps = times.slice(1).map((v, i) => v - times[i])
assert.ok(new Set(gaps).size > 15, 'the waits differ')
const first = t.pieces.find(p => p.letter === 'X' && p.from === times[0])
for (const l of 'BBRAINLO') t.take('dan', t.pieces.find(p => p.card === first.card && p.letter === l && !p.by), 1000)
assert.equal(t.canTake('dan', first, times[0] - 1), false, 'not before its time')
assert.ok(t.canTake('dan', first, times[0]), 'from its time on')
const before = JSON.stringify(t.pieces); t.refresh(); assert.equal(JSON.stringify(t.pieces), before, 'times stay the same')
for (let i = 0; i < 2000; i++) {
  const r = releaseTimes(20, end, Math.random), g = r.map((v, k) => v - (k ? r[k - 1] : end - X_FROM))
  assert.ok(r.at(-1) <= end - X_TO + 1 && g.every(v => v >= X_GAP[0] - 1 && v <= X_GAP[1] + 1), 'waits of 40 minutes to 5 hours')
}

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
