// Start of a hosted server: write the files from the environment, then run it.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { seed } from './seed.mjs'

try { seed(process.env.HUNT_DIR || join(homedir(), 'brainblox-hunt'), process.env) } catch (e) { console.error(e.message); process.exit(1) }
await import('./server.mjs')
