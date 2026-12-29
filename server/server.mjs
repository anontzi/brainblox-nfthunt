// The hunt server: keeps the card positions private, checks each claim and sends the card.
//   GAME_DIR=/path/to/game node server/server.mjs      then open http://localhost:8406/play.html
// It serves the game and the API from one address. Keys and positions are read from HUNT_DIR.
import http from 'node:http'
import { readFileSync, writeFileSync, createReadStream, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, normalize, extname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PublicKey } from '@solana/web3.js'
import { connect, loadKey, huntAddress, readHunt, readAsset, holding, send, claimCoreIx } from './chain.mjs'
import { SPAWN } from './world.mjs'

const DIR = process.env.HUNT_DIR || join(homedir(), 'brainblox-hunt')
const GAME = resolve(process.env.GAME_DIR || 'game')
const PORT = Number(process.env.PORT || 8406)
const conn = connect(process.env.RPC || 'https://api.mainnet-beta.solana.com')
const program = loadKey(join(DIR, 'program.json')).publicKey
const admin = loadKey(join(DIR, 'admin.json')).publicKey   // only the public key is used here
const server = loadKey(join(DIR, 'server.json'))
const address = huntAddress(program, admin)
const cardsFile = join(DIR, 'cards.json')
const cards = JSON.parse(readFileSync(cardsFile, 'utf8')).filter(c => c.hunt === address.toBase58())
const all = () => JSON.parse(readFileSync(cardsFile, 'utf8'))
const save = card => writeFileSync(cardsFile, JSON.stringify(all().map(c => (c.asset === card.asset && c.hunt === card.hunt ? card : c)), null, 1), { mode: 0o600 })

const hunt = await readHunt(conn, program, address)
if (!hunt) throw new Error('no hunt at ' + address.toBase58() + ': run admin.mjs create first')
if (!hunt.claimAuthority.equals(server.publicKey)) throw new Error('server.json is not the claim authority of this hunt')

// A player's position is only what the browser says. The server limits how fast it can move (flying is the
// fastest way in the game) and shows a card only when the player is close. A script can still play; this slows it.
const SPEED = 30, SLACK = 40, SEE = 70, REACH = 5
const sessions = new Map(), hits = new Map(), busy = new Set()
function limited(key, max, ms) {
  const now = Date.now(), list = (hits.get(key) || []).filter(t => now - t < ms)
  list.push(now); hits.set(key, list)
  return list.length > max
}
const open = () => cards.filter(c => !c.claimedBy)
const dist = (p, c) => Math.hypot(c.x - p.x, c.z - p.z)
const nearest = p => open().reduce((best, c) => (!best || dist(p, c) < dist(p, best) ? c : best), null)
const state = () => ({ left: open().length, total: cards.length, endsAt: hunt.endsAt * 1000 })

function move(s, x, z) {
  const now = Date.now(), reach = SPEED * Math.min(5, (now - s.at) / 1000) + s.spare, d = Math.hypot(x - s.x, z - s.z)
  const part = d > reach ? reach / d : 1
  s.x += (x - s.x) * part; s.z += (z - s.z) * part; s.at = now
  s.spare = Math.min(SLACK, reach - Math.min(d, reach))
  const c = nearest(s), d2 = c ? dist(s, c) : Infinity
  return {
    ...state(),
    heat: !c ? 'All cards claimed' : d2 < REACH ? 'Right here!' : d2 < 40 ? 'Burning hot' : d2 < 150 ? 'Warm' : d2 < 500 ? 'Cold' : 'Freezing',
    cards: open().filter(k => dist(s, k) < SEE).map(k => ({ id: cards.indexOf(k), x: k.x, z: k.z })),
    near: c && d2 < REACH ? cards.indexOf(c) : null,
  }
}

function hint(s, fx, fz) {
  const c = nearest(s)
  if (!c) return 'All cards are claimed.'
  const d = dist(s, c)
  if (d < REACH) return 'A card is right here. Press G to claim it.'
  const x = c.x - s.x, z = c.z - s.z, a = Math.atan2(fx * z - fz * x, fx * x + fz * z) * 180 / Math.PI
  const way = Math.abs(a) < 45 ? 'ahead of you' : Math.abs(a) > 135 ? 'behind you' : a > 0 ? 'on your right' : 'on your left'
  return `The nearest card is about ${(Math.round(d / 25) * 25 || 25).toLocaleString('en-US')} blocks away, ${way}.`
}

class Refused extends Error {}
async function claim(s, wallet) {
  const card = cards[nearest(s) ? cards.indexOf(nearest(s)) : -1]
  if (!card || dist(s, card) >= REACH) throw new Refused('There is no card here.')
  if (Date.now() >= hunt.endsAt * 1000) throw new Refused('This hunt has ended.')
  let winner
  try { winner = new PublicKey(wallet) } catch { throw new Refused('That is not a Solana address.') }
  if (!PublicKey.isOnCurve(winner.toBytes())) throw new Refused('That is a program address, not a wallet.')
  if (busy.has(card.asset)) throw new Refused('Someone is claiming this card right now.')
  busy.add(card.asset)
  try {
    const h = await readHunt(conn, program, address)
    const held = await holding(conn, winner, h.gateMint)
    if (held.total < h.minHold || !held.accounts.length) throw new Refused('This wallet does not hold enough $BBLX.')
    const asset = new PublicKey(card.asset), info = await readAsset(conn, asset)
    if (!info.owner.equals(address)) throw new Refused('This card is no longer in the hunt.')
    let signature
    try {
      signature = await send(conn, claimCoreIx(program, admin, server.publicKey, winner, asset, info.collection, held.accounts), [server])
    } catch (e) {
      // a timeout does not mean it failed: look at who owns the card now
      const after = await readAsset(conn, asset)
      if (!after.owner.equals(winner)) throw e
    }
    card.claimedBy = winner.toBase58(); card.signature = signature; save(card)
    console.log(new Date().toISOString(), 'claimed', card.asset, 'by', card.claimedBy, signature || '')
    return { signature }
  } finally { busy.delete(card.asset) }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.css': 'text/css', '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.jpg': 'image/jpeg' }

http.createServer(async (req, res) => {
  const json = (code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  try {
    // only answer requests addressed to this computer
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return res.writeHead(403).end()
    const url = new URL(req.url, 'http://x'), ip = req.socket.remoteAddress
    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'POST' || !String(req.headers['content-type']).startsWith('application/json')) return json(405, { error: 'POST JSON only' })
      let raw = ''
      for await (const chunk of req) { raw += chunk; if (raw.length > 2000) return json(413, { error: 'too large' }) }
      const body = JSON.parse(raw || '{}')
      if (url.pathname === '/api/session') {
        if (limited('s' + ip, 10, 60_000)) return json(429, { error: 'Too many new games. Wait a minute.' })
        const id = randomUUID()
        sessions.set(id, { ...SPAWN, at: Date.now(), spare: SLACK })
        return json(200, { id, ...state() })
      }
      const s = sessions.get(body.id)
      if (!s) return json(404, { error: 'Reload the game.' })
      if (url.pathname === '/api/move') {
        if (limited('m' + body.id, 12, 1000)) return json(429, { error: 'slow down' })
        if (![body.x, body.z].every(Number.isFinite)) return json(400, { error: 'bad position' })
        return json(200, move(s, body.x, body.z))
      }
      if (url.pathname === '/api/hint') return json(200, { text: hint(s, Number(body.fx) || 0, Number(body.fz) || -1) })
      if (url.pathname === '/api/claim') {
        if (limited('c' + ip, 6, 60_000)) return json(429, { error: 'Too many tries. Wait a minute.' })
        return json(200, await claim(s, String(body.wallet)))
      }
      return json(404, { error: 'unknown' })
    }
    const path = join(GAME, normalize(decodeURIComponent(url.pathname === '/' ? '/play.html' : url.pathname)))
    if (!path.startsWith(GAME + '/') || path.includes('/.') || !TYPES[extname(path)] || !statSync(path).isFile()) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[extname(path)] }); createReadStream(path).pipe(res)
  } catch (e) {
    if (e instanceof Refused) return json(400, { error: e.message })
    if (e.code === 'ENOENT') return res.writeHead(404).end()
    console.error(e)
    json(500, { error: 'The server could not do that. Try again.' })
  }
}).listen(PORT, '127.0.0.1', () => console.log(`hunt ${address.toBase58()}: ${open().length} of ${cards.length} cards hidden\nopen http://localhost:${PORT}/play.html`))
