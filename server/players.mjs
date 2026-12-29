// What players are told about each other: where the others nearby stand and which character they play.
// Never a wallet, an IP or a session id (the id is what moves that player).
export const CHARACTERS = ['Toly', 'Mert', 'Alon', 'Cat', 'Dog']
const NEAR = 60, MOST = 20, AWAY_MS = 3000

export function others(sessions, me, now) {
  const d = s => Math.hypot(s.x - me.x, s.z - me.z)
  return [...sessions.values()]
    .filter(s => s !== me && s.wallet && now - s.at < AWAY_MS && d(s) < NEAR)
    .sort((a, b) => d(a) - d(b)).slice(0, MOST)
    .map(s => ({ tag: s.tag, c: s.c, x: +s.x.toFixed(2), y: +s.y.toFixed(2), z: +s.z.toFixed(2), flying: !!s.flying }))
}

// The character and height a game reports, kept within what the game can show.
export function look(s, body) {
  s.c = CHARACTERS.includes(body.c) ? body.c : CHARACTERS[0]
  if (Number.isFinite(body.y)) s.y = Math.max(-64, Math.min(256, body.y))
}
