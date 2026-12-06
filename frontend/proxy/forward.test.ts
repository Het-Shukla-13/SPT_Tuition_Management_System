// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  buildDownstreamHeaders,
  buildUpstreamHeaders,
  buildUpstreamUrl,
  errorEnvelope,
  stripCookieDomain,
} from "./forward";

const BACKEND = "https://spt-backend.onrender.com";
const PUBLIC = "https://spt-tuition.pages.dev";

describe("buildUpstreamUrl", () => {
  it("keeps the path and query string and swaps the origin", () => {
    expect(buildUpstreamUrl(`${PUBLIC}/api/v1/admin/students/?page=2&search=a%20b`, BACKEND)).toBe(
      `${BACKEND}/api/v1/admin/students/?page=2&search=a%20b`,
    );
  });

  it("ignores any path on BACKEND_ORIGIN", () => {
    expect(buildUpstreamUrl(`${PUBLIC}/api/v1/health/`, `${BACKEND}/`)).toBe(
      `${BACKEND}/api/v1/health/`,
    );
  });
});

describe("buildUpstreamHeaders", () => {
  const info = {
    clientIp: "49.36.1.1",
    publicHost: "spt-tuition.pages.dev",
    proxySecret: "s3cret",
  };

  it("forwards cookies, auth and the CSRF header", () => {
    const incoming = new Headers({
      Cookie: "tms_refresh=abc; tms_device=def",
      Authorization: "Bearer xyz",
      "X-Requested-With": "XMLHttpRequest",
      "Content-Type": "multipart/form-data; boundary=x",
    });
    const headers = buildUpstreamHeaders(incoming, info);
    expect(headers.get("Cookie")).toBe("tms_refresh=abc; tms_device=def");
    expect(headers.get("Authorization")).toBe("Bearer xyz");
    expect(headers.get("X-Requested-With")).toBe("XMLHttpRequest");
    expect(headers.get("Content-Type")).toBe("multipart/form-data; boundary=x");
  });

  it("overwrites forwarding headers the visitor tried to fake", () => {
    const incoming = new Headers({
      "X-Forwarded-For": "6.6.6.6",
      "X-Forwarded-Proto": "http",
      "X-Forwarded-Host": "evil.example",
      "X-Real-IP": "6.6.6.6",
      "X-Proxy-Secret": "guess",
      "X-Proxy-Client-IP": "6.6.6.6",
      "CF-Connecting-IP": "49.36.1.1",
      Forwarded: "for=6.6.6.6",
      Host: "spt-tuition.pages.dev",
      Connection: "keep-alive",
    });
    const headers = buildUpstreamHeaders(incoming, info);
    expect(headers.get("X-Forwarded-For")).toBe("49.36.1.1");
    expect(headers.get("X-Proxy-Client-IP")).toBe("49.36.1.1");
    expect(headers.get("X-Forwarded-Proto")).toBe("https");
    expect(headers.get("X-Forwarded-Host")).toBe("spt-tuition.pages.dev");
    expect(headers.get("X-Proxy-Secret")).toBe("s3cret");
    for (const name of ["X-Real-IP", "CF-Connecting-IP", "Forwarded", "Host", "Connection"]) {
      expect(headers.has(name)).toBe(false);
    }
  });

  it("sends no client IP or secret when they are unknown", () => {
    const headers = buildUpstreamHeaders(new Headers({ "X-Forwarded-For": "6.6.6.6" }), {
      ...info,
      clientIp: null,
      proxySecret: "",
    });
    expect(headers.has("X-Forwarded-For")).toBe(false);
    expect(headers.has("X-Proxy-Client-IP")).toBe(false);
    expect(headers.has("X-Proxy-Secret")).toBe(false);
  });
});

describe("stripCookieDomain", () => {
  it("removes Domain and keeps every other attribute", () => {
    expect(
      stripCookieDomain(
        "tms_refresh=abc; Domain=spt-backend.onrender.com; Path=/api/v1/auth/; HttpOnly; Secure; SameSite=Lax",
      ),
    ).toBe("tms_refresh=abc; Path=/api/v1/auth/; HttpOnly; Secure; SameSite=Lax");
  });

  it("leaves cookies without Domain alone (including an Expires date with a comma)", () => {
    const cookie =
      "tms_device=x; expires=Thu, 01 Jan 2027 00:00:00 GMT; Path=/api/v1/auth/; HttpOnly";
    expect(stripCookieDomain(cookie)).toBe(cookie);
  });
});

describe("buildDownstreamHeaders", () => {
  it("keeps every Set-Cookie separate", () => {
    const upstream = new Headers();
    upstream.append("Content-Type", "application/json");
    upstream.append(
      "Set-Cookie",
      "tms_refresh=r1; Path=/api/v1/auth/; HttpOnly; Secure; SameSite=Lax",
    );
    upstream.append(
      "Set-Cookie",
      "tms_device=d1; expires=Thu, 01 Jan 2027 00:00:00 GMT; Domain=.onrender.com; Path=/api/v1/auth/; HttpOnly",
    );
    upstream.append("X-Request-ID", "abc123abc123");
    const headers = buildDownstreamHeaders(upstream, BACKEND, PUBLIC);
    expect(headers.getSetCookie()).toEqual([
      "tms_refresh=r1; Path=/api/v1/auth/; HttpOnly; Secure; SameSite=Lax",
      "tms_device=d1; expires=Thu, 01 Jan 2027 00:00:00 GMT; Path=/api/v1/auth/; HttpOnly",
    ]);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("X-Request-ID")).toBe("abc123abc123");
  });

  it("points redirects to the backend back at the frontend", () => {
    const upstream = new Headers({ Location: `${BACKEND}/api/v1/health/` });
    expect(buildDownstreamHeaders(upstream, BACKEND, PUBLIC).get("Location")).toBe(
      `${PUBLIC}/api/v1/health/`,
    );
    const relative = new Headers({ Location: "/api/v1/health/" });
    expect(buildDownstreamHeaders(relative, BACKEND, PUBLIC).get("Location")).toBe(
      "/api/v1/health/",
    );
  });
});

describe("errorEnvelope", () => {
  it("uses the API's standard envelope", async () => {
    const response = errorEnvelope(502, "NETWORK_ERROR", "Can't reach the server.");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      success: false,
      message: "Can't reach the server.",
      data: null,
      errors: null,
      error_code: "NETWORK_ERROR",
      meta: null,
    });
    expect(response.headers.get("X-Proxy-Error")).toBeNull();
  });

  it("tags the proxy's own failures so they differ from backend errors", () => {
    const response = errorEnvelope(
      504,
      "NETWORK_ERROR",
      "Can't reach the server.",
      "upstream-unreachable",
    );
    expect(response.status).toBe(504);
    expect(response.headers.get("X-Proxy-Error")).toBe("upstream-unreachable");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
