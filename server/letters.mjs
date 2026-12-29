// The letter hunt. Every card has its own set of letters spread over the world; a wallet that collects
// B R A I N B L O X for one card wins that card. Letters are shared: a letter someone holds is off the map.
export const WORD = 'BRAINBLOX'
export const ON_MAP = { B: 20, R: 10, A: 10, I: 10, N: 10, L: 10, O: 10, X: 1 }   // per card
export const NEED = { B: 2, R: 1, A: 1, I: 1, N: 1, L: 1, O: 1, X: 1 }            // per player, per card
export const DAILY = 3                    // cards a wallet can collect letters for in 24 hours
const DAY = 24 * 3600_000
const HOUR = 3600_000
export const X_FROM = 60 * HOUR, X_TO = 6 * HOUR   // the X letters appear between these two times before the hunt ends
export const X_GAP = [40 * 60_000, 5 * HOUR]       // the wait from one X to the next

/** `count` release times at uneven intervals, so nobody can tell when the next X appears. `random()` is in [0, 1). */
export function releaseTimes(count, endsAt, random) {
  const from = endsAt - X_FROM, room = X_FROM - X_TO
  let gaps, sum
  for (let tries = 0; tries < 200; tries++) {
    gaps = Array.from({ length: count }, () => X_GAP[0] + random() * (X_GAP[1] - X_GAP[0]))
    sum = gaps.reduce((a, b) => a + b, 0)
    if (sum <= room) break
  }
  const fit = Math.min(1, room / sum)   // more cards than the gaps allow: keep the shape, squeeze it into the window
  let t = from
  return gaps.map(g => Math.round(t += g * fit))
}

/** `pieces` is the saved list, `cards` the hunt's cards, `spot` gives a random place in the world. With `endsAt`, the X of
 *  each card stays off the map until its own random time; letters a wallet picked up are kept until the hunt ends. */
export function letterStore(pieces, cards, spot, save = () => {}, { endsAt = 0, random = Math.random } = {}) {
  let nextId = pieces.reduce((n, p) => Math.max(n, p.id + 1), 1)
  const won = wallet => cards.some(c => c.claimedBy === wallet)

  /** Make the letters of new cards, remove those of won cards, and give every X its time. */
  function refresh() {
    let changed = false
    const openAssets = new Set(cards.filter(c => !c.claimedBy).map(c => c.asset))
    for (let i = pieces.length - 1; i >= 0; i--) if (!openAssets.has(pieces[i].card)) { pieces.splice(i, 1); changed = true }
    const have = new Set(pieces.map(p => p.card))
    for (const card of openAssets) {
      if (have.has(card)) continue
      for (const [letter, n] of Object.entries(ON_MAP)) for (let i = 0; i < n; i++) pieces.push({ id: nextId++, card, letter, ...spot(), by: null, at: 0 })
      changed = true
    }
    const waiting = endsAt ? pieces.filter(p => p.letter === 'X' && p.from === undefined) : []
    if (waiting.length) {
      const times = releaseTimes(waiting.length, endsAt, random)
      for (const p of waiting) { p.from = times.splice(Math.floor(random() * times.length), 1)[0]; changed = true }
    }
    if (changed) save()
  }

  const held = (wallet, card) => pieces.filter(p => p.by === wallet && p.card === card)
  const today = (wallet, now) => new Set(pieces.filter(p => p.by === wallet && now - p.at < DAY).map(p => p.card))
  function canTake(wallet, p, now) {
    if (p.by || won(wallet) || now < (p.from || 0)) return false
    const cardsToday = today(wallet, now)
    if (!cardsToday.has(p.card) && cardsToday.size >= DAILY) return false
    const mine = held(wallet, p.card)
    // X is the last letter: only a player with the other eight can see it, so it can never get stuck
    if (p.letter === 'X') return mine.length === WORD.length - 1
    return mine.filter(k => k.letter === p.letter).length < NEED[p.letter]
  }
  function take(wallet, p, now) { p.by = wallet; p.at = now; save() }
  function release(p) { p.by = null; p.at = 0; save() }

  /** What the wallet has for every card that is still open, most complete first. */
  function progress(wallet) {
    return cards.map((c, card) => {
      if (c.claimedBy) return null
      const mine = wallet ? held(wallet, c.asset) : []
      const have = {}
      for (const p of mine) have[p.letter] = (have[p.letter] || 0) + 1
      return { card, have, count: mine.length }
    }).filter(Boolean).sort((a, b) => b.count - a.count || a.card - b.card)
  }
  return { pieces, refresh, canTake, take, release, progress, won, today }
}
