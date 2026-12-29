import assert from 'node:assert/strict'
import { clientIp, allowedHost, corsHeaders } from '../server/net.mjs'

const req = h => ({ headers: h, socket: { remoteAddress: '10.0.0.1' } })
assert.equal(clientIp(req({ 'x-forwarded-for': '1.2.3.4' })), '10.0.0.1', 'no proxy set: the header is ignored')
assert.equal(clientIp(req({ 'x-forwarded-for': '1.2.3.4' }), 'X-Forwarded-For'), '1.2.3.4')
assert.equal(clientIp(req({ 'x-forwarded-for': '9.9.9.9, 1.2.3.4' }), 'x-forwarded-for'), '1.2.3.4', 'a made-up first entry is not used')
assert.equal(clientIp(req({}), 'x-real-ip'), '10.0.0.1')

assert.ok(allowedHost('localhost:8406', 8406))
assert.ok(!allowedHost('hunt.example.com', 8406))
assert.ok(allowedHost('hunt.example.com', 8406, 'hunt.example.com'))
assert.ok(!allowedHost('evil.example.com', 8406, 'hunt.example.com'))
const site = 'https://brainblox.world'
assert.equal(corsHeaders(site, `${site}, https://www.brainblox.world`)['access-control-allow-origin'], site)
assert.deepEqual(corsHeaders('https://evil.example', site), {})
assert.deepEqual(corsHeaders(site), {}, 'nothing is allowed until GAME_ORIGIN is set')
assert.deepEqual(corsHeaders(undefined, site), {})
console.log('net: ok')
