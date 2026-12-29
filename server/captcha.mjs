// "Are you human?" check with Cloudflare Turnstile. A player has to pass it to see and pick up letters, and again
// every PASS_MS. It stops plain scripts; it does not stop someone who pays a solving service or solves it by hand.
export const PASS_MS = 10 * 60_000
const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

/** Null when neither key is set (the check is off). Both keys are needed to turn it on. */
export function turnstile(siteKey = '', secret = '', fetcher = fetch) {
  if (!siteKey && !secret) return null
  if (!siteKey || !secret) throw new Error('Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET, or neither.')
  return {
    siteKey,
    /** Ask Cloudflare whether the token from the browser is real. A token works once. */
    async verify(token, ip) {
      if (typeof token !== 'string' || !token || token.length > 2048) return false
      const r = await fetcher(VERIFY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret, response: token, remoteip: ip }), signal: AbortSignal.timeout(10_000) })
      const j = await r.json()
      return j.success === true && (!j.action || j.action === 'hunt')
    },
  }
}
