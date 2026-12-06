/**
 * Pure helpers for the Cloudflare Pages Function in functions/api/[[path]].ts,
 * which relays every /api/* request from the browser to the Django backend
 * (deploy/FREE_HOSTING.md). Kept free of Cloudflare-only APIs so they can be
 * unit-tested with plain fetch types.
 *
 * Why a proxy at all: the refresh-token and trusted-device cookies are
 * HttpOnly + SameSite=Lax, and Safari drops cookies of other sites. So the
 * browser must only ever talk to the frontend's own origin.
 */

export const PROXY_SECRET_HEADER = "X-Proxy-Secret";
export const PROXY_CLIENT_IP_HEADER = "X-Proxy-Client-IP";

// Per-connection headers (RFC 9110 §7.6.1): never forwarded by a proxy.
const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/** Headers the browser must never be able to set for the backend. */
function isSpoofable(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === "host" ||
    lower === "forwarded" ||
    lower === "x-real-ip" ||
    lower === "true-client-ip" ||
    lower.startsWith("x-forwarded-") ||
    lower.startsWith("x-proxy-") ||
    lower.startsWith("cf-")
  );
}

/** The backend URL for an incoming request: same path and query string. */
export function buildUpstreamUrl(requestUrl: string, backendOrigin: string): string {
  const incoming = new URL(requestUrl);
  const origin = new URL(backendOrigin);
  return new URL(incoming.pathname + incoming.search, origin.origin).toString();
}

export type ForwardInfo = {
  /** The visitor's IP as Cloudflare saw it (CF-Connecting-IP). */
  clientIp: string | null;
  /** The frontend's host, e.g. spt-tuition.pages.dev. */
  publicHost: string;
  proxySecret: string;
};

/**
 * Request headers for the backend: everything the browser sent (Cookie,
 * Authorization, X-Requested-With, Content-Type...) except hop-by-hop and
 * forwarding headers, which are replaced by values only the proxy decides.
 */
export function buildUpstreamHeaders(incoming: Headers, info: ForwardInfo): Headers {
  const headers = new Headers();
  incoming.forEach((value, name) => {
    if (HOP_BY_HOP.includes(name.toLowerCase()) || isSpoofable(name)) return;
    headers.append(name, value);
  });
  if (info.clientIp) {
    headers.set("X-Forwarded-For", info.clientIp);
    headers.set(PROXY_CLIENT_IP_HEADER, info.clientIp);
  }
  headers.set("X-Forwarded-Proto", "https");
  headers.set("X-Forwarded-Host", info.publicHost);
  if (info.proxySecret) headers.set(PROXY_SECRET_HEADER, info.proxySecret);
  return headers;
}

/** Remove any `Domain=` attribute so the cookie belongs to the frontend's host. */
export function stripCookieDomain(setCookie: string): string {
  return setCookie
    .split(";")
    .filter((part, index) => index === 0 || !/^\s*domain\s*=/i.test(part))
    .join(";");
}

/**
 * Response headers for the browser. Every Set-Cookie is kept as its own
 * header (login sets the refresh AND the trusted-device cookie at once), and a
 * redirect to the backend's own origin is pointed back at the frontend.
 */
export function buildDownstreamHeaders(
  upstream: Headers,
  backendOrigin: string,
  publicOrigin: string,
): Headers {
  const headers = new Headers();
  upstream.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (lower === "set-cookie" || HOP_BY_HOP.includes(lower)) return;
    headers.append(name, value);
  });
  for (const cookie of upstream.getSetCookie()) {
    headers.append("Set-Cookie", stripCookieDomain(cookie));
  }
  const location = headers.get("Location");
  const backend = new URL(backendOrigin).origin;
  if (location?.startsWith(backend)) {
    headers.set("Location", publicOrigin + location.slice(backend.length));
  }
  return headers;
}

/**
 * Marks responses the proxy produced itself, so they can be told apart from
 * errors the backend returned (for example a 502 from Render).
 */
export const PROXY_ERROR_HEADER = "X-Proxy-Error";

/**
 * The API's standard error envelope, for failures of the proxy itself.
 * `proxyError` names the failure in the X-Proxy-Error header.
 */
export function errorEnvelope(
  status: number,
  errorCode: string,
  message: string,
  proxyError?: string,
): Response {
  const body = {
    success: false,
    message,
    data: null,
    errors: null,
    error_code: errorCode,
    meta: null,
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(proxyError ? { [PROXY_ERROR_HEADER]: proxyError } : {}),
    },
  });
}
