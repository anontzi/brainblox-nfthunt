// Solana helpers shared by the hunt server and the admin tool.
import { readFileSync } from 'node:fs'
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from '@solana/web3.js'

export const CORE = new PublicKey('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d')
export const loadKey = path => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))))
export const connect = url => new Connection(url, 'confirmed')
export const huntAddress = (program, admin) => PublicKey.findProgramAddressSync([Buffer.from('hunt'), admin.toBuffer()], program)[0]

const meta = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b }
export const send = (conn, ix, signers) => sendAndConfirmTransaction(conn, new Transaction().add(ix), signers)

/** Owner, collection, name and metadata link of a Metaplex Core asset. */
export async function readAsset(conn, asset) {
  const info = await conn.getAccountInfo(asset)
  if (!info) return null
  if (!info.owner.equals(CORE) || info.data[0] !== 1) throw new Error(`${asset.toBase58()} is not a Metaplex Core asset`)
  // key 1 | owner 32 | update authority: 1 byte kind, then 32 bytes (kind 2 = collection)
  const owner = new PublicKey(info.data.subarray(1, 33))
  const collection = info.data[33] === 2 ? new PublicKey(info.data.subarray(34, 66)) : null
  // then the name and the metadata link, each as a 4 byte length and the text
  let at = info.data[33] === 0 ? 34 : 66
  const text = () => { const n = info.data.readUInt32LE(at); at += 4 + n; return info.data.toString('utf8', at - n, at) }
  const name = text(), uri = text()
  return { owner, collection, name, uri }
}

export async function readHunt(conn, program, address) {
  const info = await conn.getAccountInfo(address)
  if (!info) return null
  if (!info.owner.equals(program) || info.data.length !== 113) throw new Error('not a hunt account of this program')
  const d = info.data, key = at => new PublicKey(d.subarray(at, at + 32))
  return { admin: key(0), claimAuthority: key(32), gateMint: key(64), minHold: d.readBigUInt64LE(96), endsAt: Number(d.readBigInt64LE(104)) }
}

/** The wallet's token accounts for the gate token and their total. */
export async function holding(conn, wallet, mint) {
  const { value } = await conn.getParsedTokenAccountsByOwner(wallet, { mint })
  const accounts = value.map(v => ({ pubkey: v.pubkey, amount: BigInt(v.account.data.parsed.info.tokenAmount.amount) }))
    .filter(a => a.amount > 0n).sort((a, b) => (b.amount > a.amount ? 1 : -1)).slice(0, 8)
  return { accounts: accounts.map(a => a.pubkey), total: accounts.reduce((n, a) => n + a.amount, 0n) }
}

export const createHuntIx = (program, admin, claimAuthority, gateMint, minHold, endsAt) => new TransactionInstruction({
  programId: program,
  keys: [meta(admin, true, true), meta(huntAddress(program, admin), true), meta(SystemProgram.programId)],
  data: Buffer.concat([Buffer.from([0]), claimAuthority.toBuffer(), gateMint.toBuffer(), u64(minHold), u64(endsAt)]),
})
export const setMinIx = (program, admin, minHold) => new TransactionInstruction({
  programId: program, keys: [meta(admin, false, true), meta(huntAddress(program, admin), true)], data: Buffer.concat([Buffer.from([1]), u64(minHold)]),
})
export const claimCoreIx = (program, admin, claimAuthority, winner, asset, collection, gates) => new TransactionInstruction({
  programId: program,
  keys: [meta(claimAuthority, true, true), meta(huntAddress(program, admin)), meta(winner), meta(asset, true), meta(collection || CORE),
    meta(CORE), meta(SystemProgram.programId), ...gates.map(g => meta(g))],
  data: Buffer.from([4]),
})
export const withdrawCoreIx = (program, admin, asset, collection) => new TransactionInstruction({
  programId: program,
  keys: [meta(admin, true, true), meta(huntAddress(program, admin)), meta(asset, true), meta(collection || CORE), meta(CORE), meta(SystemProgram.programId)],
  data: Buffer.from([5]),
})
/** An ordinary Core transfer signed by the current owner (used to deposit a card, or send it on). */
export const transferCoreIx = (owner, asset, collection, newOwner) => new TransactionInstruction({
  programId: CORE,
  keys: [meta(asset, true), meta(collection || CORE), meta(owner, true, true), meta(owner, false, true), meta(newOwner), meta(SystemProgram.programId), meta(CORE)],
  data: Buffer.from([14, 0]),
})
