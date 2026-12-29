// Running the hunt server behind a hosting proxy.

// The player's address. Behind a proxy every connection comes from the proxy, so the limits would count all
// players as one. `header` is the one the proxy sets (IP_HEADER); its last entry is what the proxy itself added,
// anything before it came from the player and is not trusted. Leave it empty when there is no proxy.
export function clientIp(req, header = '') {
  const v = header && req.headers[header.toLowerCase()]
  return (v && String(v).split(',').pop().trim()) || req.socket.remoteAddress
}

// The game may be on another site than this server (GAME_ORIGIN, a comma list such as https://brainblox.world).
// These headers let a browser on that site read the answers. They are no protection against scripts.
export function corsHeaders(origin, allowed = '') {
  if (!origin || !allowed.split(',').map(a => a.trim()).includes(origin)) return {}
  return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600', vary: 'origin' }
}

// Requests must be addressed to this computer, or to the public name of the hunt (PUBLIC_HOST).
export const allowedHost = (host, port, publicHost = '') =>
  [`localhost:${port}`, `127.0.0.1:${port}`, ...(publicHost ? [publicHost] : [])].includes(host)
