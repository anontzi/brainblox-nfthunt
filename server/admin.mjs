// Admin tool for one hunt. Keys and card positions stay in HUNT_DIR (default ~/brainblox-hunt), never in git.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomInt } from 'node:crypto'
import { Keypair, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js'
import { connect, loadKey, huntAddress, readHunt, readAsset, holding, send, createHuntIx, setMinIx, transferCoreIx, withdrawCoreIx } from './chain.mjs'
import { randomSpot } from './world.mjs'

const DIR = process.env.HUNT_DIR || join(homedir(), 'brainblox-hunt')
const RPC = process.env.RPC || 'https://api.mainnet-beta.solana.com'
const BBLX = process.env.GATE_MINT || 'FTm1bfhjFwbecFL5EeFXb5hU6Rj6jnV72szmAMWFpump'
const file = n => join(DIR, n)
const cards = () => (existsSync(file('cards.json')) ? JSON.parse(readFileSync(file('cards.json'), 'utf8')) : [])
const saveCards = c => writeFileSync(file('cards.json'), JSON.stringify(c, null, 1), { mode: 0o600 })
const sol = n => (n / LAMPORTS_PER_SOL).toFixed(4) + ' SOL'
const tx = s => `https://solscan.io/tx/${s}`

const [cmd, a1, a2] = process.argv.slice(2)
const conn = connect(RPC)

if (cmd === 'keys') {
  mkdirSync(DIR, { recursive: true, mode: 0o700 })
  for (const n of ['program', 'admin', 'server']) {
    if (!existsSync(file(n + '.json'))) writeFileSync(file(n + '.json'), JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: 'wx' })
    console.log(n.padEnd(8), loadKey(file(n + '.json')).publicKey.toBase58())
  }
  console.log(`Keys are in ${DIR}. Back them up and never share them.`)
  process.exit(0)
}

const program = loadKey(file('program.json')).publicKey
const admin = loadKey(file('admin.json')), server = loadKey(file('server.json'))
const hunt = huntAddress(program, admin.publicKey)

if (cmd === 'cost') {
  const size = readFileSync(a1).length
  const programData = await conn.getMinimumBalanceForRentExemption(size + 45)
  console.log(`program size ${size} bytes`)
  console.log(`rent locked by the deploy: about ${sol(programData)}, plus fees`)
  console.log(`admin balance:  ${sol(await conn.getBalance(admin.publicKey))}  ${admin.publicKey.toBase58()}`)
  console.log(`server balance: ${sol(await conn.getBalance(server.publicKey))}  ${server.publicKey.toBase58()}`)
} else if (cmd === 'create') {
  // create <minimum BBLX> <hours>
  const min = Number(a1), hours = Number(a2)
  if (!(min >= 0) || !(hours > 0)) throw new Error('usage: create <minimum tokens> <hours>')
  const { value } = await conn.getTokenSupply(new PublicKey(BBLX))
  const raw = BigInt(Math.round(min)) * 10n ** BigInt(value.decimals)
  const ends = Math.floor(Date.now() / 1000 + hours * 3600)
  console.log(tx(await send(conn, createHuntIx(program, admin.publicKey, server.publicKey, new PublicKey(BBLX), raw, ends), [admin])))
  console.log(`hunt ${hunt.toBase58()} created: minimum ${min} BBLX, ends ${new Date(ends * 1000).toLocaleString()}`)
} else if (cmd === 'deposit') {
  // deposit <card address>: move a card from the admin wallet into the hunt and hide it
  const asset = new PublicKey(a1), h = await readHunt(conn, program, hunt)
  if (!h) throw new Error('create the hunt first')
  let info = await readAsset(conn, asset)
  if (!info) throw new Error('card not found')
  if (!info.owner.equals(hunt)) {
    if (!info.owner.equals(admin.publicKey)) throw new Error(`first send the card to the admin wallet ${admin.publicKey.toBase58()} (it is owned by ${info.owner.toBase58()})`)
    console.log(tx(await send(conn, transferCoreIx(admin.publicKey, asset, info.collection, hunt), [admin])))
  }
  const list = cards()
  if (!list.some(c => c.asset === a1 && c.hunt === hunt.toBase58())) {
    // NEAR_SPAWN=1 puts the card next to the start point, for a test run
    const spot = process.env.NEAR_SPAWN ? { x: 160.5, z: 54.5 } : randomSpot(randomInt)
    list.push({ hunt: hunt.toBase58(), asset: a1, ...spot })
    saveCards(list)
  }
  console.log('card is in the hunt and hidden in the world')
} else if (cmd === 'min') {
  const { value } = await conn.getTokenSupply(new PublicKey(BBLX))
  console.log(tx(await send(conn, setMinIx(program, admin.publicKey, BigInt(Math.round(Number(a1))) * 10n ** BigInt(value.decimals)), [admin])))
} else if (cmd === 'status') {
  const h = await readHunt(conn, program, hunt)
  console.log('program', program.toBase58())
  console.log('hunt   ', hunt.toBase58(), h ? `minimum ${h.minHold} (raw units), ends ${new Date(h.endsAt * 1000).toLocaleString()}` : '(not created)')
  console.log('admin  ', admin.publicKey.toBase58(), sol(await conn.getBalance(admin.publicKey)))
  console.log('server ', server.publicKey.toBase58(), sol(await conn.getBalance(server.publicKey)))
  for (const c of cards()) {
    const i = await readAsset(conn, new PublicKey(c.asset))
    console.log('card   ', c.asset, !i ? 'missing' : i.owner.toBase58() === c.hunt ? 'in the hunt' : `owned by ${i.owner.toBase58()}`)
  }
} else if (cmd === 'holding') {
  const h = await holding(conn, new PublicKey(a1), new PublicKey(BBLX))
  console.log('raw units held:', h.total.toString())
} else if (cmd === 'withdraw') {
  const asset = new PublicKey(a1), info = await readAsset(conn, asset)
  console.log(tx(await send(conn, withdrawCoreIx(program, admin.publicKey, asset, info.collection), [admin])))
} else if (cmd === 'return') {
  // return <card> <wallet>: send a card from the admin wallet back to you
  const asset = new PublicKey(a1), info = await readAsset(conn, asset)
  console.log(tx(await send(conn, transferCoreIx(admin.publicKey, asset, info.collection, new PublicKey(a2)), [admin])))
} else {
  console.log('commands: keys | cost <program.so> | create <min> <hours> | deposit <card> | status | holding <wallet> | min <tokens> | withdraw <card> | return <card> <wallet>')
}
