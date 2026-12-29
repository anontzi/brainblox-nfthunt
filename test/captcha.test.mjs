import assert from 'node:assert/strict'
import { turnstile } from '../server/captcha.mjs'

assert.equal(turnstile(), null, 'no keys: the check is off')
assert.throws(() => turnstile('site'), /both/)
assert.throws(() => turnstile('', 'secret'), /both/)

let sent, reply
const t = turnstile('site', 'secret', async (url, o) => { sent = JSON.parse(o.body); return { json: async () => reply } })
reply = { success: true, action: 'hunt' }
assert.equal(await t.verify('token', '1.2.3.4'), true)
assert.deepEqual(sent, { secret: 'secret', response: 'token', remoteip: '1.2.3.4' })
assert.equal(await t.verify(''), false)
assert.equal(await t.verify(undefined), false)
assert.equal(await t.verify('x'.repeat(2049)), false)
reply = { success: false }; assert.equal(await t.verify('used'), false)
reply = { success: true, action: 'login' }; assert.equal(await t.verify('other'), false, 'a token from another form')
console.log('captcha: all checks passed')
