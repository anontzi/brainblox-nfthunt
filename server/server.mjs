// The hunt server: keeps the letter positions private, tracks who holds which letter and sends the won card.
//   GAME_DIR=/path/to/game node server/server.mjs      then open http://localhost:8406/play.html
// It serves the game and the API from one address. Keys and positions are read from HUNT_DIR.
import http from 'node:http'
import { readFileSync, writeFileSync, renameSync, existsSync, createReadStream, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, normalize, extname, resolve } from 'node:path'
import { randomUUID, randomInt } from 'node:crypto'
import { PublicKey } from '@solana/web3.js'
import { connect, loadKey, huntAddress, readHunt, readAsset, holding, send, claimCoreIx } from './chain.mjs'
import { SPAWN, randomSpot } from './world.mjs'
import { letterStore, DAILY } from './letters.mjs'
import { clientIp, allowedHost, corsHeaders } from './net.mjs'
import { turnstile, PASS_MS } from './captcha.mjs'
import { others, look } from './players.mjs'

const DIR = process.env.HUNT_DIR || join(homedir(), 'brainblox-hunt')
const GAME = resolve(process.env.GAME_DIR || 'game')
const PORT = Number(process.env.PORT || 8406)
// Hosting: HOST=0.0.0.0 to accept the proxy's connections, PUBLIC_HOST=the hunt's domain, IP_HEADER=the header
// in which the proxy passes the player's address.
const HOST = process.env.HOST || '127.0.0.1', PUBLIC_HOST = process.env.PUBLIC_HOST || '', IP_HEADER = process.env.IP_HEADER || ''
const captcha = turnstile(process.env.TURNSTILE_SITE_KEY, process.env.TURNSTILE_SECRET)
if (!captcha) console.warn('CAPTCHA is off: set TURNSTILE_SITE_KEY and TURNSTILE_SECRET to stop plain scripts.')
const conn = connect(process.env.RPC || 'https://api.mainnet-beta.solana.com')
// Only the addresses of the program and the admin are needed here, so a hosted server gets them as PROGRAM and ADMIN
// and the admin's key stays on the admin's computer. server.json is the one key this server signs with.
const address58 = (name, file) => (process.env[name] ? new PublicKey(process.env[name]) : loadKey(join(DIR, file)).publicKey)
const program = address58('PROGRAM', 'program.json'), admin = address58('ADMIN', 'admin.json')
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
const FLY = 30, WALK = 9, SLACK = 15, SEE = 5, REACH = 2, LAND_MS = 5000, PER_IP = 2, IDLE_MS = 30_000
const sessions = new Map(), hits = new Map(), busy = new Set()
let joined = 0   // a number per game, the only name other players get for it
function limited(key, max, ms) {
  const now = Date.now(), list = (hits.get(key) || []).filter(t => now - t < ms)
  list.push(now); hits.set(key, list)
  return list.length > max
}
const open = () => cards.filter(c => !c.claimedBy)
const dist = (p, c) => Math.hypot(c.x - p.x, c.z - p.z)
const state = () => ({ left: open().length, total: cards.length, endsAt: hunt.endsAt * 1000 })

const piecesFile = join(DIR, `letters-${address.toBase58()}.json`)
const pieces = existsSync(piecesFile) ? JSON.parse(readFileSync(piecesFile, 'utf8')) : []
const letters = letterStore(pieces, cards, () => randomSpot(randomInt), () => {
  writeFileSync(piecesFile + '.tmp', JSON.stringify(pieces), { mode: 0o600 }); renameSync(piecesFile + '.tmp', piecesFile)
}, { endsAt: hunt.endsAt * 1000, random: () => randomInt(2 ** 32) / 2 ** 32 })
letters.refresh()

const names = new Map()
for (const c of cards) readAsset(conn, new PublicKey(c.asset)).then(a => names.set(c.asset, a?.name)).catch(() => {})
const progress = s => letters.progress(s.wallet).map(p => ({ ...p, name: names.get(cards[p.card].asset) || `Card ${p.card + 1}` }))

// the nearest letter this player may pick up
function nearest(s) {
  let best = null, at = Infinity
  const now = Date.now()
  for (const p of pieces) {
    const d = dist(s, p)
    if (d < at && letters.canTake(s.wallet, p, now)) { best = p; at = d }
  }
  return best
}
const piece = p => ({ id: p.id, card: cards.findIndex(c => c.asset === p.card), letter: p.letter, x: p.x, z: p.z })

const human = s => !captcha || Date.now() < s.humanUntil

function move(s, x, z, flying) {
  const now = Date.now(), reach = (flying ? FLY : WALK) * Math.min(5, (now - s.at) / 1000) + s.spare, d = Math.hypot(x - s.x, z - s.z)
  const part = d > reach ? reach / d : 1
  s.x += (x - s.x) * part; s.z += (z - s.z) * part; s.at = now
  s.spare = Math.min(SLACK, reach - Math.min(d, reach))
  letters.refresh()
  const nothing = heat => ({ ...state(), heat, cards: [], near: null, progress: progress(s), won: !!s.wallet && letters.won(s.wallet) })
  if (!s.wallet) return nothing('Set your wallet to start collecting letters.')
  if (letters.won(s.wallet)) return nothing('You won a card. One card per wallet.')
  if (!human(s)) return { ...nothing('Confirm you are human to see letters'), check: true }
  // no searching from the air: a flying player gets no letters and cannot pick any up
  s.flying = flying
  if (flying) { s.flewAt = now; return nothing('Land to search for letters') }
  if (now - s.flewAt < LAND_MS) return nothing('Just landed. Look around in a few seconds.')
  // the nearby ones first, so only those are checked against the rules
  const seen = pieces.filter(p => dist(s, p) < SEE && letters.canTake(s.wallet, p, now))
  const close = seen.filter(p => dist(s, p) < REACH).sort((a, b) => dist(s, a) - dist(s, b))[0]
  const used = letters.today(s.wallet, now).size
  return { ...state(), today: used, daily: DAILY, heat: !open().length ? 'All cards are won' : close ? 'Right here!' : used >= DAILY ? `${DAILY} cards today: only their letters show.` : 'No hints. Look for letters.', cards: seen.map(piece), near: close ? piece(close) : null, progress: progress(s), won: false }
}

// The hunt gives no distance, no direction and no warmer or colder: players have to see the letters.
function hint() {
  if (!open().length) return 'All cards are won.'
  return 'No hints in this hunt. Walk around and pick up letters. Collect BRAINBLOX for one card to win it. The X letters appear at random times, and you see one once you have the other eight.'
}

class Refused extends Error {}
const { decimals } = (await conn.getTokenSupply(hunt.gateMint)).value

async function checkWallet(wallet) {
  let key
  try { key = new PublicKey(wallet) } catch { throw new Refused('That is not a Solana address.') }
  if (!PublicKey.isOnCurve(key.toBytes())) throw new Refused('That is a program address, not a wallet.')
  const h = await readHunt(conn, program, address)
  const held = await holding(conn, key, h.gateMint)
  if (held.total < h.minHold || !held.accounts.length) {
    const min = (Number(h.minHold) / 10 ** decimals).toLocaleString('en-US')
    throw Object.assign(new Refused(`You need at least ${min} $BBLX to play. Buy it, then try again.`), { buy: `https://jup.ag/swap/SOL-${h.gateMint.toBase58()}` })
  }
  return { key, held }
}

// Pick up the letter the player is standing on. The X completes the word and sends the card.
async function claim(s) {
  if (!s.wallet) throw new Refused('Set your wallet first.')
  if (!human(s)) throw new Refused('Confirm you are human first.')
  if (s.flying || Date.now() - s.flewAt < LAND_MS) throw new Refused('Stay on the ground for a few seconds, then try again.')
  if (Date.now() >= hunt.endsAt * 1000) throw new Refused('This hunt has ended.')
  letters.refresh()
  const p = nearest(s)
  if (!p || dist(s, p) >= REACH) throw new Refused('There is no letter here for you.')
  // the balance is checked on every pickup, so selling after joining stops the collecting
  if (p.letter !== 'X') { await checkWallet(s.wallet); if (p.by) throw new Refused('Someone else just took that letter.'); letters.take(s.wallet, p, Date.now()); return { letter: p.letter, progress: progress(s) } }
  const card = cards.find(c => c.asset === p.card)
  if (busy.has(card.asset) || busy.has(s.wallet)) throw new Refused('This card is being sent right now.')
  busy.add(card.asset); busy.add(s.wallet)
  letters.take(s.wallet, p, Date.now())
  try {
    const { key: winner, held } = await checkWallet(s.wallet)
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
    console.log(new Date().toISOString(), 'won', card.asset, 'by', card.claimedBy, signature || '')
    letters.refresh()
    return { letter: 'X', won: true, signature, progress: progress(s) }
  } catch (e) {
    letters.release(p)   // the X goes back, the other eight letters stay
    throw e
  } finally { busy.delete(card.asset); busy.delete(s.wallet) }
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

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.css': 'text/css', '.bin': 'application/octet-stream', '.gguf': 'application/octet-stream', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.jpg': 'image/jpeg' }

http.createServer(async (req, res) => {
  const json = (code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  try {
    // only answer requests addressed to this computer, or to the hunt's own domain
    if (!allowedHost(req.headers.host, PORT, PUBLIC_HOST)) return res.writeHead(403).end()
    const url = new URL(req.url, 'http://x'), ip = clientIp(req, IP_HEADER)
    if (url.pathname.startsWith('/api/')) {
      for (const [k, v] of Object.entries(corsHeaders(req.headers.origin, process.env.GAME_ORIGIN))) res.setHeader(k, v)
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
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
        sessions.set(id, { ...SPAWN, y: 0, tag: ++joined, at: now, spare: SLACK, flewAt: 0, humanUntil: 0, ip })
        return json(200, { id, captcha: captcha?.siteKey || null, ...state() })
      }
      const s = sessions.get(body.id)
      if (!s) return json(404, { error: 'Reload the game.' })
      if (url.pathname === '/api/move') {
        if (limited('m' + body.id, 12, 1000)) return json(429, { error: 'slow down' })
        if (![body.x, body.z].every(Number.isFinite)) return json(400, { error: 'bad position' })
        look(s, body)
        const seen = move(s, body.x, body.z, body.flying === true)
        return json(200, { ...seen, players: others(sessions, s, Date.now()) })
      }
      if (url.pathname === '/api/human') {
        if (limited('h' + ip, 10, 60_000)) return json(429, { error: 'Too many tries. Wait a minute.' })
        if (captcha && !await captcha.verify(body.token, ip)) return json(403, { error: 'That check did not pass. Try again.' })
        s.humanUntil = Date.now() + PASS_MS
        return json(200, { ok: true })
      }
      if (url.pathname === '/api/hint') return json(200, { text: hint() })
      if (url.pathname === '/api/wallet') {
        if (limited('w' + ip, 6, 60_000)) return json(429, { error: 'Too many tries. Wait a minute.' })
        await checkWallet(String(body.wallet))
        s.wallet = String(body.wallet)
        return json(200, { wallet: s.wallet })
      }
      if (url.pathname === '/api/claim') {
        if (limited('c' + ip, 30, 60_000)) return json(429, { error: 'Too many tries. Wait a minute.' })
        return json(200, await claim(s))
      }
      return json(404, { error: 'unknown' })
    }
    const art = /^\/art\/(\d{1,4})$/.exec(url.pathname)
    if (art) {
      const p = cards[art[1]] && await picture(cards[art[1]])
      if (!p) return res.writeHead(404).end()
      // the pictures are public, and the game on brainblox.world draws them in its 3D world
      return res.writeHead(200, { 'content-type': p.type, 'access-control-allow-origin': '*' }).end(p.body)
    }
    const path = join(GAME, normalize(decodeURIComponent(url.pathname === '/' ? '/play.html' : url.pathname)))
    if (!path.startsWith(GAME + '/') || path.includes('/.') || !TYPES[extname(path)] || !statSync(path).isFile()) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[extname(path)] }); createReadStream(path).pipe(res)
  } catch (e) {
    if (e instanceof Refused) return json(400, { error: e.message, buy: e.buy })
    if (e.code === 'ENOENT') return res.writeHead(404).end()
    console.error(e)
    json(500, { error: 'The server could not do that. Try again.' })
  }
}).listen(PORT, HOST, () => console.log(`hunt ${address.toBase58()}: ${open().length} of ${cards.length} cards to win, ${pieces.filter(q => !q.by).length} letters on the map\nopen http://localhost:${PORT}/play.html`))
