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

// A player's position and flying state are only what the browser says, so a script can search the map. These limits
// make that slow: cards are sent only from close by, walking has a walking speed limit, a player who was flying has to
// stay on the ground for a few seconds before seeing cards, and one connection gets only a few players at a time.
const FLY = 30, WALK = 9, SLACK = 15, SEE = 25, REACH = 2, LAND_MS = 5000, PER_IP = 2, IDLE_MS = 30_000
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

function move(s, x, z, flying) {
  const now = Date.now(), reach = (flying ? FLY : WALK) * Math.min(5, (now - s.at) / 1000) + s.spare, d = Math.hypot(x - s.x, z - s.z)
  const part = d > reach ? reach / d : 1
  s.x += (x - s.x) * part; s.z += (z - s.z) * part; s.at = now
  s.spare = Math.min(SLACK, reach - Math.min(d, reach))
  // no searching from the air: a flying player gets no cards, no heat and no claim
  s.flying = flying
  if (flying) { s.flewAt = now; return { ...state(), heat: 'Land to search for cards', cards: [], near: null } }
  if (now - s.flewAt < LAND_MS) return { ...state(), heat: 'Just landed. Look around in a few seconds.', cards: [], near: null }
  const c = nearest(s), d2 = c ? dist(s, c) : Infinity
  return {
    ...state(),
    heat: !c ? 'All cards claimed' : d2 < REACH ? 'Right here!' : 'No hints. Look for the card.',
    cards: open().filter(k => dist(s, k) < SEE).map(k => ({ id: cards.indexOf(k), x: k.x, z: k.z })),
    near: c && d2 < REACH ? cards.indexOf(c) : null,
  }
}

// The hunt gives no distance, no direction and no warmer or colder: players have to see the card.
function hint(s) {
  if (!nearest(s)) return 'All cards are claimed.'
  return 'No hints in this hunt. Walk around and look. A light and a claim button show up when you are right next to a card.'
}

class Refused extends Error {}
async function claim(s, wallet) {
  if (s.flying || Date.now() - s.flewAt < LAND_MS) throw new Refused('Stay on the ground for a few seconds, then claim.')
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

// The picture of each card comes from its NFT metadata. The server fetches it and hands it to the game,
// so the browser can draw it without asking another site.
const pictures = new Map()
const link = u => String(u).replace(/^ipfs:\/\/(ipfs\/)?/, 'https://ipfs.io/ipfs/')
async function download(url, max) {
  if (!url.startsWith('https://')) throw new Error('not an https link: ' + url)
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`${r.status} from ${url}`)
  const body = Buffer.from(await r.arrayBuffer())
  if (body.length > max) throw new Error('too large: ' + url)
  return { body, type: String(r.headers.get('content-type')) }
}
function picture(card) {
  if (!pictures.has(card.asset)) {
    pictures.set(card.asset, (async () => {
      const { uri } = await readAsset(conn, new PublicKey(card.asset))
      const meta = JSON.parse((await download(link(uri), 1e6)).body)
      const file = await download(link(meta.image), 15e6)
      const b = file.body
      const type = b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null
      if (!type) throw new Error('not a PNG, JPEG or WebP: ' + meta.image)
      console.log('picture ready for', card.asset)
      return { body: b, type }
    })().catch(e => { pictures.delete(card.asset); console.error('no picture for', card.asset + ':', e.message); return null }))
  }
  return pictures.get(card.asset)
}
open().forEach(picture)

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
        const now = Date.now()
        for (const [k, v] of sessions) if (now - v.at > IDLE_MS) sessions.delete(k)
        if ([...sessions.values()].filter(v => v.ip === ip).length >= PER_IP) return json(429, { error: 'Too many games from your connection. Close one, wait 30 seconds and reload.' })
        const id = randomUUID()
        sessions.set(id, { ...SPAWN, at: now, spare: SLACK, flewAt: 0, ip })
        return json(200, { id, ...state() })
      }
      const s = sessions.get(body.id)
      if (!s) return json(404, { error: 'Reload the game.' })
      if (url.pathname === '/api/move') {
        if (limited('m' + body.id, 12, 1000)) return json(429, { error: 'slow down' })
        if (![body.x, body.z].every(Number.isFinite)) return json(400, { error: 'bad position' })
        return json(200, move(s, body.x, body.z, body.flying === true))
      }
      if (url.pathname === '/api/hint') return json(200, { text: hint(s) })
      if (url.pathname === '/api/claim') {
        if (limited('c' + ip, 6, 60_000)) return json(429, { error: 'Too many tries. Wait a minute.' })
        return json(200, await claim(s, String(body.wallet)))
      }
      return json(404, { error: 'unknown' })
    }
    const art = /^\/art\/(\d{1,4})$/.exec(url.pathname)
    if (art) {
      const p = cards[art[1]] && await picture(cards[art[1]])
      if (!p) return res.writeHead(404).end()
      return res.writeHead(200, { 'content-type': p.type }).end(p.body)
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
