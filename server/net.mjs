// Running the hunt server behind a hosting proxy.

// The player's address. Behind a proxy every connection comes from the proxy, so the limits would count all
// players as one. `header` is the one the proxy sets (IP_HEADER); its last entry is what the proxy itself added,
// anything before it came from the player and is not trusted. Leave it empty when there is no proxy.
export function clientIp(req, header = '') {
  const v = header && req.headers[header.toLowerCase()]
  return (v && String(v).split(',').pop().trim()) || req.socket.remoteAddress
}

// Requests must be addressed to this computer, or to the public name of the hunt (PUBLIC_HOST).
export const allowedHost = (host, port, publicHost = '') =>
  [`localhost:${port}`, `127.0.0.1:${port}`, ...(publicHost ? [publicHost] : [])].includes(host)
