// The layout of the Q404 world, the same numbers as the game (game.js): 320 x 288 block chunks, 6 blocks apart.
export const W = 320, H = 288, GAP = 6
export const LENGTH = 3767038   // bytes of q404.bin, one block each
const CHUNK = W * H, COLS = Math.ceil(Math.sqrt(Math.ceil(LENGTH / CHUNK)))
export const SPAWN = { x: 160, z: 40 }
export function randomSpot(randomInt) {
  const k = randomInt(LENGTH), n = Math.floor(k / CHUNK), r = k % CHUNK
  return { x: (n % COLS) * (W + GAP) + r % W + .5, z: Math.floor(n / COLS) * (H + GAP) + Math.floor(r / W) + .5 }
}
