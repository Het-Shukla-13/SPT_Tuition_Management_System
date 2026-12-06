/**
 * Cloudflare Pages Function: relays every /api/* request to the Django backend
 * on Render, so the browser only ever talks to this (the frontend's) origin and
 * the HttpOnly login cookies stay first-party. See deploy/FREE_HOSTING.md.
 *
 * Pages environment variables (Settings -> Variables and Secrets):
 *   BACKEND_ORIGIN  e.g. https://spt-backend.onrender.com
 *   PROXY_SECRET    the same value as PROXY_SHARED_SECRET on Render (encrypt it)
 *
 * Bodies are streamed, not buffered: PDF uploads (up to 20 MB) pass straight
 * through. Cloudflare accepts request bodies up to 100 MB on the free plan.
 */
import {
  buildDownstreamHeaders,
  buildUpstreamHeaders,
  buildUpstreamUrl,
  errorEnvelope,
} from "../../proxy/forward";

interface Env {
  BACKEND_ORIGIN?: string;
  PROXY_SECRET?: string;
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const backendOrigin = env.BACKEND_ORIGIN?.trim();
  if (!backendOrigin) {
    return errorEnvelope(
      503,
      "PROXY_NOT_CONFIGURED",
      "The app isn't connected to its server yet. Please tell the institute office.",
      "not-configured",
    );
  }

  const url = new URL(request.url);
  const headers = buildUpstreamHeaders(request.headers, {
    clientIp: request.headers.get("CF-Connecting-IP"),
    publicHost: url.host,
    proxySecret: env.PROXY_SECRET ?? "",
  });
  const hasBody = request.method !== "GET" && request.method !== "HEAD";

  let upstream: Response;
  try {
    upstream = await fetch(buildUpstreamUrl(request.url, backendOrigin), {
      method: request.method,
      headers,
      body: hasBody ? request.body : null,
      // Let the browser see redirects (rewritten to this origin), never follow them here.
      redirect: "manual",
    });
  } catch (error) {
    // 504 (not 502) so monitors can tell "Cloudflare couldn't reach Render"
    // apart from a 502 that Render itself returned. Shows in Pages real-time logs.
    console.error("Proxy could not reach the backend:", error);
    return errorEnvelope(
      504,
      "NETWORK_ERROR",
      "Can't reach the server. Please try again in a minute.",
      "upstream-unreachable",
    );
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: buildDownstreamHeaders(upstream.headers, backendOrigin, url.origin),
  });
};
