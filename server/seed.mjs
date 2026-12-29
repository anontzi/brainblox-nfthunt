// A hosted server has no files copied to it by hand: the server key and the cards can arrive as environment
// variables and are written to HUNT_DIR once. A file that is already there is never overwritten, because the
// server records winners in it. The values are secrets and are never printed.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FILES = { HUNT_SERVER_KEY: 'server.json', HUNT_CARDS: 'cards.json' }

export function seed(dir, env) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, file] of Object.entries(FILES)) {
    const value = env[name], path = join(dir, file)
    delete env[name]
    if (existsSync(path)) continue
    if (!value) throw new Error(`Set ${name} to the contents of ${file}, or put ${file} in ${dir}.`)
    // the parser's own message would quote the value
    try { if (!Array.isArray(JSON.parse(value))) throw new Error() } catch { throw new Error(`${name} is not the contents of ${file}.`) }
    writeFileSync(path, value, { mode: 0o600, flag: 'wx' })
  }
}
