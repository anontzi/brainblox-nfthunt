import assert from 'node:assert/strict'
import { others, look } from '../server/players.mjs'

const p = (tag, x, extra = {}) => ({ tag, x, z: 0, y: 5, c: 'Cat', wallet: 'w' + tag, ip: '1.1.1.1', at: 10_000, ...extra })
const me = p(1, 0)
const all = new Map([['a', me], ['b', p(2, 10)], ['c', p(3, 500)], ['d', p(4, 5, { at: 0 })], ['e', p(5, 5, { wallet: undefined })]])
const seen = others(all, me, 10_500)
assert.deepEqual(seen.map(s => s.tag), [2], 'only others who are near, still here and playing')
assert.deepEqual(Object.keys(seen[0]).sort(), ['c', 'flying', 'tag', 'x', 'y', 'z'], 'no wallet, IP or session id')

look(me, { c: 'Dog', y: 9999 }); assert.equal(me.c, 'Dog'); assert.equal(me.y, 256)
look(me, { c: '<script>', y: 'no' }); assert.equal(me.c, 'Toly'); assert.equal(me.y, 256)
console.log('players: ok')
