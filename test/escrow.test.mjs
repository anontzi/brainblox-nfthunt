// Runs the escrow against a throwaway local validator. Needs solana-test-validator on PATH and a built program.
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults'
import { generateSigner, keypairIdentity, publicKey as pk } from '@metaplex-foundation/umi'
import { mplCore, createCollection, create, transfer, fetchAsset, fetchCollection, ruleSet } from '@metaplex-foundation/mpl-core'
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from '@solana/web3.js'
import { createMint, mintTo, getOrCreateAssociatedTokenAccount, getAssociatedTokenAddressSync, getAccount,
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from '@solana/spl-token'

const PROGRAM = Keypair.generate().publicKey
const so = new URL('../program/target/deploy/brainblox_nfthunt.so', import.meta.url).pathname
const CORE = new PublicKey('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d')
// Metaplex Core is not built here: point MPL_CORE_SO at its program binary (see README) to run the Core checks.
const coreSo = process.env.MPL_CORE_SO
if (coreSo && !existsSync(coreSo)) throw new Error('MPL_CORE_SO does not exist: ' + coreSo)
const ledger = mkdtempSync(tmpdir() + '/hunt-')
const validator = spawn('solana-test-validator', ['--reset', '--quiet', '--ledger', ledger, '--bpf-program', PROGRAM.toBase58(), so, ...(coreSo ? ['--bpf-program', CORE.toBase58(), coreSo] : [])], { stdio: 'ignore' })
process.on('exit', () => validator.kill())

const conn = new Connection('http://127.0.0.1:8899', 'confirmed')
for (let i = 0; ; i++) { try { await conn.getLatestBlockhash(); if ((await conn.getSlot()) > 2) break } catch (e) { if (i > 120) throw e } await new Promise(r => setTimeout(r, 500)) }

const admin = Keypair.generate(), server = Keypair.generate(), holder = Keypair.generate(), poor = Keypair.generate()
for (const k of [admin, server, holder, poor]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 5e9), 'confirmed')

// the gate token is a Token-2022 mint here with 6 decimals; 1.5M of it opens the hunt
const MIN = 1_500_000n * 1_000_000n
const gate = await createMint(conn, admin, admin.publicKey, null, 6, undefined, undefined, TOKEN_2022_PROGRAM_ID)
const gateAccount = async (owner, amount) => {
  const a = await getOrCreateAssociatedTokenAccount(conn, admin, gate, owner, false, undefined, undefined, TOKEN_2022_PROGRAM_ID)
  if (amount) await mintTo(conn, admin, gate, a.address, admin, amount, [], undefined, TOKEN_2022_PROGRAM_ID)
  return a.address
}
const holderGate = await gateAccount(holder.publicKey, MIN)
const poorGate = await gateAccount(poor.publicKey, MIN - 1n)

const [config] = PublicKey.findProgramAddressSync([Buffer.from('hunt'), admin.publicKey.toBuffer()], PROGRAM)
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b }
const meta = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
const send = (keys, data, signers) => sendAndConfirmTransaction(conn, new Transaction().add(new TransactionInstruction({ programId: PROGRAM, keys, data })), signers)
const fails = async (p, code) => { try { await p } catch (e) { const t = String(e.message) + (e.logs || e.transactionLogs || []).join('\n'); assert.match(t, new RegExp(code == null ? 'failed|Error' : `custom program error: 0x${code}\\b`), t); return } assert.fail('should have failed') }

const card = async (program = TOKEN_PROGRAM_ID) => {
  const mint = await createMint(conn, admin, admin.publicKey, null, 0, undefined, undefined, program)
  const vault = await getOrCreateAssociatedTokenAccount(conn, admin, mint, config, true, undefined, undefined, program)
  await mintTo(conn, admin, mint, vault.address, admin, 1, [], undefined, program)
  return { mint, vault: vault.address, program }
}
const ata = (c, owner) => getAssociatedTokenAddressSync(c.mint, owner, true, c.program)
const move = (c, payer, owner) => [meta(payer, true, true), meta(config), ...(owner ? [meta(owner)] : []), meta(c.mint), meta(c.vault, true), meta(ata(c, owner || payer), true),
  meta(c.program), meta(ASSOCIATED_TOKEN_PROGRAM_ID), meta(SystemProgram.programId)]
const claim = (c, winner, gates, signer = server) => send([...move(c, signer.publicKey, winner), ...gates.map(g => meta(g))], Buffer.from([2]), [signer])
const withdraw = c => send(move(c, admin.publicKey), Buffer.from([3]), [admin])

let n = 0
const ok = name => console.log(`ok ${++n}  ${name}`)

const ends = Math.floor(Date.now() / 1000) + 45
await send([meta(admin.publicKey, true, true), meta(config, true), meta(SystemProgram.programId)],
  Buffer.concat([Buffer.from([0]), server.publicKey.toBuffer(), gate.toBuffer(), u64(MIN), u64(ends)]), [admin])
ok('hunt created')
const a = await card(), b = await card(TOKEN_2022_PROGRAM_ID), c = await card()
ok('cards deposited')

await fails(claim(a, poor.publicKey, [poorGate]), 3); ok('wallet below the minimum is refused')
await fails(claim(a, holder.publicKey, [holderGate], poor), 1); ok('only the hunt server can claim')
await fails(claim(a, poor.publicKey, [holderGate]), 4); ok("another wallet's balance does not count")
await fails(claim(a, poor.publicKey, [poorGate, poorGate]), 4); ok('the same token account cannot be counted twice')
await fails(claim(a, config, [holderGate]), 2); ok('a program address is not a wallet')
await claim(a, holder.publicKey, [holderGate])
assert.equal((await getAccount(conn, ata(a, holder.publicKey), 'confirmed', a.program)).amount, 1n); ok('a holder gets the card')
await claim(b, holder.publicKey, [holderGate])
assert.equal((await getAccount(conn, ata(b, holder.publicKey), 'confirmed', b.program)).amount, 1n); ok('a Token-2022 card works too')
await fails(claim(a, holder.publicKey, [holderGate]), 4); ok('a claimed card cannot be claimed again')

const setMin = (k, v) => send([meta(k.publicKey, false, true), meta(config, true)], Buffer.concat([Buffer.from([1]), u64(v)]), [k])
await fails(setMin(server, 1n), 0); ok('only the admin can change the minimum')
await fails(withdraw(c), 6); ok('cards cannot be withdrawn while the hunt runs')
await setMin(admin, MIN - 1n)
await claim(c, poor.publicKey, [poorGate]); ok('after lowering the minimum the smaller wallet can claim')

const d = await card()
while (Math.floor(Date.now() / 1000) < ends + 3) await new Promise(r => setTimeout(r, 1000))
await fails(claim(d, holder.publicKey, [holderGate]), 7); ok('no claim after the end')
await withdraw(d)
assert.equal((await getAccount(conn, ata(d, admin.publicKey))).amount, 1n); ok('unclaimed cards return to the admin after the end')

if (coreSo) {
  const umi = createUmi('http://127.0.0.1:8899', 'confirmed').use(mplCore())
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(admin.secretKey)))
  const tx = { confirm: { commitment: 'confirmed' } }
  // a second hunt, still running, for Core cards
  const admin2 = Keypair.generate(); await conn.confirmTransaction(await conn.requestAirdrop(admin2.publicKey, 5e9), 'confirmed')
  const [config2] = PublicKey.findProgramAddressSync([Buffer.from('hunt'), admin2.publicKey.toBuffer()], PROGRAM)
  const ends2 = Math.floor(Date.now() / 1000) + 40
  await send([meta(admin2.publicKey, true, true), meta(config2, true), meta(SystemProgram.programId)],
    Buffer.concat([Buffer.from([0]), server.publicKey.toBuffer(), gate.toBuffer(), u64(MIN), u64(ends2)]), [admin2])
  // a collection with a royalties plugin, like graded card collections use
  const collection = generateSigner(umi)
  await createCollection(umi, { collection, name: 'Test cards', uri: 'https://example.invalid/c.json',
    plugins: [{ type: 'Royalties', basisPoints: 200, creators: [{ address: umi.identity.publicKey, percentage: 100 }], ruleSet: ruleSet('None') }] }).sendAndConfirm(umi, tx)
  const coll = await fetchCollection(umi, collection.publicKey)
  const coreCard = async (inCollection = true) => {
    const asset = generateSigner(umi)
    await create(umi, { asset, name: 'Card', uri: 'https://example.invalid/a.json', ...(inCollection ? { collection: coll } : {}) }).sendAndConfirm(umi, tx)
    // deposit the way an owner would: an ordinary Core transfer to the hunt address
    await transfer(umi, { asset: await fetchAsset(umi, asset.publicKey), ...(inCollection ? { collection: coll } : {}), newOwner: pk(config2.toBase58()) }).sendAndConfirm(umi, tx)
    return { key: new PublicKey(asset.publicKey), collection: inCollection ? new PublicKey(collection.publicKey) : CORE }
  }
  const owner = async c => String((await fetchAsset(umi, pk(c.key.toBase58()), { commitment: 'confirmed' })).owner)
  const claimCore = (c, winner, gates, signer = server) => send([meta(signer.publicKey, true, true), meta(config2), meta(winner), meta(c.key, true), meta(c.collection),
    meta(CORE), meta(SystemProgram.programId), ...gates.map(g => meta(g))], Buffer.from([4]), [signer])
  const withdrawCore = c => send([meta(admin2.publicKey, true, true), meta(config2), meta(c.key, true), meta(c.collection), meta(CORE), meta(SystemProgram.programId)], Buffer.from([5]), [admin2])

  const x = await coreCard(), y = await coreCard(false), z = await coreCard()
  assert.equal(await owner(x), config2.toBase58()); ok('Core cards deposited')
  await fails(claimCore(x, poor.publicKey, [await gateAccount(Keypair.generate().publicKey, 0n)])); ok('Core: a wallet without the holding is refused')
  await fails(claimCore(x, holder.publicKey, [holderGate], poor), 1); ok('Core: only the hunt server can claim')
  await claimCore(x, holder.publicKey, [holderGate]); assert.equal(await owner(x), holder.publicKey.toBase58()); ok('Core: a holder gets a card from a collection with royalties')
  await claimCore(y, holder.publicKey, [holderGate]); assert.equal(await owner(y), holder.publicKey.toBase58()); ok('Core: a card without a collection works')
  await fails(claimCore(x, holder.publicKey, [holderGate]), 4); ok('Core: a claimed card cannot be claimed again')
  await fails(withdrawCore(z), 6); ok('Core: no withdraw while the hunt runs')
  while (Math.floor(Date.now() / 1000) < ends2 + 3) await new Promise(r => setTimeout(r, 1000))
  await fails(claimCore(z, holder.publicKey, [holderGate]), 7); ok('Core: no claim after the end')
  await withdrawCore(z); assert.equal(await owner(z), admin2.publicKey.toBase58()); ok('Core: unclaimed card returns to the admin after the end')
} else console.log('Metaplex Core checks skipped: set MPL_CORE_SO')

console.log(`\nall ${n} checks passed`)
process.exit(0)
