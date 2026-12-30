/**
 * ============================================================================
 * FILE: feedWebSocket.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It opens the WebSocket for the live price feed (the feed path of the
 *   broker server). It is the ONLY place where such a socket is created. The
 *   special thing it does: on a phone it sends an EMPTY "Origin" header.
 *
 * WHY WE NEED IT
 *   When React Native opens a socket on a phone, it adds an Origin header by
 *   itself. That header says "this request comes from the web site at the
 *   socket's own address". The broker feed only allows a fixed list of web
 *   sites, and it refused that automatic value with a 403 error. So the
 *   phone could never connect, and the price list stayed on "Connecting...".
 *   An empty Origin means "I am a native app, not a web page", and the feed
 *   accepts it. In a web browser the page is never allowed to change the
 *   Origin, so on web we keep the browser's own value.
 *   (The older note under this header tells the same story in short.)
 *
 * WHO USES THIS FILE
 *   - orrnnDemoPublicMarketSocket.ts : the price socket for a guest who is
 *     not logged in.
 *   - quotesSocket/QuotesWebSocketService.ts : the price socket for a
 *     logged-in user.
 *   A test checks that both of them open their socket only through this file.
 *
 * HOW IT WORKS
 *   1. The caller gives the socket address and the platform name (android,
 *      ios or web).
 *   2. On web: open a normal socket with only the address.
 *   3. On a phone: open the socket with no sub-protocol and with the extra
 *      headers below (an empty Origin).
 *
 * WORDS YOU WILL SEE
 *   - WebSocket   : a connection to the server that stays open, so the server
 *                   can push new prices at any time.
 *   - handshake   : the first request that opens the socket.
 *   - header      : a small named value sent with that first request.
 *   - Origin      : a header that says which web site made the request.
 *   - allowlist   : a list of the only values the server accepts.
 *   - 403         : the server's answer code for "not allowed".
 *   - constructor : the function that builds a new object (here: a socket).
 */

// ----------------------------------------------------------------------------
// SECTION 1: THE HEADERS SENT WITH EVERY NATIVE FEED SOCKET
// ----------------------------------------------------------------------------

// Quote feed (/ws/feed) sockets must be opened without an Origin header.
//
// React Native's native WebSocket adds `Origin: https://<socket host>` to every
// handshake unless the caller supplies its own `origin` header. The broker
// feed enforces a browser-origin allowlist, and Orrnn (service.orrnn.com)
// rejects its own host with `403 {"reason":"origin_not_allowlisted"}`, so every
// connection from the phone failed and quotes stayed on "Connecting...".
// An empty origin is what a native (non-browser) client means, and the feed
// accepts it on both Orrnn and Trivanta. Browsers never let pages override
// Origin, so web keeps the platform default.
// The extra headers: one origin header whose value is empty. Because we give
// our own origin header, React Native does not add its automatic one. The
// read-only marker at the end of the line stops any code from changing it.
export const FEED_SOCKET_HEADERS = { origin: '' } as const;

// ----------------------------------------------------------------------------
// SECTION 2: THE SHAPE OF THE SOCKET BUILDER
// The phone's socket builder accepts a third, extra argument with headers.
// The standard web type does not know about it, so we describe it here.
// ----------------------------------------------------------------------------

type NativeWebSocketConstructor = new (
  // The address of the socket server.
  url: string,

  // Optional sub-protocol names. We pass nothing (null) for the feed.
  protocols?: string | string[] | null,

  // Optional extra settings. Here only the headers of the first request.
  options?: { headers: Record<string, string> } | null,
) => WebSocket;

// ----------------------------------------------------------------------------
// SECTION 3: OPEN A FEED SOCKET
// ----------------------------------------------------------------------------

// Extracts an optional account JWT carried in `?token=<jwt>` on authenticated
// `/ws/feed` or `/ws/v2` URLs so native handshakes also pass `Authorization: Bearer`
// alongside the empty Origin header (guest `/ws/feed?broker_id=...` has no token).
const extractQueryAuthToken = (url: string): string | null => {
  const queryStart = url.indexOf('?');
  if (queryStart < 0) return null;
  const hashStart = url.indexOf('#', queryStart + 1);
  const query = hashStart >= 0 ? url.slice(queryStart + 1, hashStart) : url.slice(queryStart + 1);
  if (!query) return null;
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = eq >= 0 ? part.slice(0, eq) : part;
    if (key !== 'token') continue;
    const rawValue = eq >= 0 ? part.slice(eq + 1) : '';
    if (!rawValue) return null;
    try {
      const decoded = decodeURIComponent(rawValue).trim();
      return decoded || null;
    } catch {
      const trimmed = rawValue.trim();
      return trimmed || null;
    }
  }
  return null;
};

export function createFeedWebSocket(
  // The address of the feed socket.
  url: string,

  // The platform name of the device (android, ios or web).
  platformOs: string,

  // The socket builder to use. Normally the built-in one. Tests pass a fake
  // builder here, so they can see which arguments were used.
  WebSocketImpl: NativeWebSocketConstructor = WebSocket as unknown as NativeWebSocketConstructor,
): WebSocket {
  // In a web browser we cannot change the Origin header at all.
  if (platformOs === 'web') {
    // So open a normal socket with only the address.
    return new WebSocketImpl(url);
  }

  // On a phone: open the socket with no sub-protocol and with a fresh copy of
  // the headers above (the empty origin). When the URL carries an authenticated
  // account JWT (`?token=<jwt>`), also send `Authorization: Bearer <jwt>` so
  // proxies and backend group LP feed selectors always authenticate the stream.
  const headers: Record<string, string> = { ...FEED_SOCKET_HEADERS };
  const authToken = extractQueryAuthToken(url);
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  return new WebSocketImpl(url, null, { headers });
}
