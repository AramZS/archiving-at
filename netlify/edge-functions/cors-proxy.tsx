// Netlify Edge Function port of webrecorder/wabac-cors-proxy (index.js).
// Route: /proxy/<absolute-url>   e.g. /proxy/https://example.com/a.html?x=1
// No imports on purpose: runs on Netlify's Deno runtime and under plain `deno test`.

// Origins allowed to call the proxy (browser Origin header). null = any origin.
const ALLOWED_ORIGINS: string[] | null = [
  "http://localhost:8000",
  "https://replayweb.page",
  "https://webrecorder.github.io",
  "http://127.0.0.1:5173/",
  "https://archiving.at/"
];

// Upstream hosts the proxy may fetch (URL.host). null = any host (open proxy, avoid).
const ALLOWED_TARGETS: string[] | null = null;

const TS_URL = /([\d]+)id_\/(https?:.*)/;
const PREFIX = "/proxy/";

// Request headers never forwarded upstream (Netlify/CDN plumbing + proxy-private).
const DROP_PREFIXES = ["x-nf-", "x-forwarded-", "x-pywb-", "cf-"];
const DROP_NAMES = new Set([
  "host", "x-proxy-referer", "x-proxy-user-agent", "x-proxy-cookie",
  "x-owt-no-https", "client-ip", "x-real-ip", "x-country", "x-language",
  "forwarded", "x-bb-ip",
]);

export default async function handler(request: Request): Promise<Response> {
  const origin = request.headers.get("Origin");

  if (ALLOWED_ORIGINS && origin && !ALLOWED_ORIGINS.includes(origin)) {
    return json({ error: "origin not allowed" }, 403);
  }
  if (request.method === "OPTIONS") return handleOptions(request, origin);

  const target = parseTarget(request.url);
  if (!target) return json({ error: "not found" }, 404);
  if (ALLOWED_TARGETS && !ALLOWED_TARGETS.includes(target.host)) {
    return json({ error: "target not allowed" }, 403);
  }

  const headers = buildUpstreamHeaders(request, target);
  const body = request.method === "GET" || request.method === "HEAD" ? null : request.body;
  const resp = await fetchWithRedirCheck(
    target.href, request.method, headers, body,
    request.headers.get("x-owt-no-https") !== null,
  );

  const out = new Headers(resp.headers);

  const setCookie = resp.headers.get("set-cookie");
  if (setCookie) out.set("X-Proxy-Set-Cookie", setCookie);

  // Wrap 3xx as 200 so fetch() callers can read the redirect.
  let status = resp.status;
  if ([301, 302, 303, 307, 308].includes(resp.status)) {
    out.set("x-redirect-status", String(resp.status));
    out.set("x-redirect-statusText", resp.statusText);
    const loc = resp.headers.get("location") ?? resp.location;
    if (loc) out.set("x-orig-location", loc);
    if (resp.ts) out.set("x-orig-ts", resp.ts);
    status = 200;
  }

  addCORSHeaders(out, origin, resp);

  let respBody: BodyInit | null = resp.body;
  if (status > 400 && status !== 404 && !resp.headers.get("memento-datetime")) {
    respBody = `Sorry, this page could not be loaded (Error Status: ${status})`;
    out.delete("content-length");
    out.delete("content-encoding");
  }
  // Deno's fetch() decodes gzip/br bodies but leaves Content-Encoding and the
  // encoded Content-Length in the headers. Strip both or clients fail to decode.
  if (resp.headers.has("content-encoding")) {
    out.delete("content-encoding");
    out.delete("content-length");
  }
  // Redirect bodies are not needed and 3xx->200 must not carry a stale length.
  if (resp.status !== status) out.delete("content-length");

  return new Response(status === 204 || status === 304 ? null : respBody, {
    status,
    statusText: resp.statusText,
    headers: out,
  });
}

export const config = { path: "/proxy/*" };

// ---------------------------------------------------------------------------
function parseTarget(requestUrl: string): URL | null {
  const u = new URL(requestUrl);
  if (!u.pathname.startsWith(PREFIX)) return null;
  // Rebuild "<path><search>" after the prefix; CDNs may collapse "https://" to "https:/".
  let raw = (u.pathname + u.search).slice(PREFIX.length);
  raw = raw.replace(/^(https?:\/)([^/])/, "$1/$2");
  if (raw.startsWith("//")) raw = "https:" + raw;
  try {
    const t = new URL(raw);
    return t.protocol === "http:" || t.protocol === "https:" ? t : null;
  } catch {
    return null;
  }
}

function buildUpstreamHeaders(request: Request, target: URL): Headers {
  const h = new Headers();
  for (const [name, value] of request.headers) {
    const n = name.toLowerCase();
    if (DROP_NAMES.has(n) || DROP_PREFIXES.some((p) => n.startsWith(p))) continue;
    // Never forward the caller's own Origin/Referer (they point at the proxy page).
    if (n === "origin" || n === "referer" || n.startsWith("sec-fetch-")) continue;
    h.set(name, value);
  }

  const referrer = request.headers.get("x-proxy-referer");
  if (referrer) {
    h.set("Referer", referrer);
    try {
      const refOrigin = new URL(referrer).origin;
      if (refOrigin !== target.origin) {
        h.set("Origin", refOrigin);
        h.set("Sec-Fetch-Site", "cross-origin");
      } else {
        h.set("Sec-Fetch-Site", "same-origin");
      }
    } catch { /* bad referer: ignore */ }
  }

  const ua = request.headers.get("x-proxy-user-agent");
  if (ua) h.set("User-Agent", ua);
  const cookie = request.headers.get("x-proxy-cookie");
  if (cookie) h.set("Cookie", cookie);
  return h;
}

type Resp = Response & { location?: string; ts?: string };

async function fetchWithRedirCheck(
  url: string, method: string, headers: Headers, body: BodyInit | null, noHttps: boolean,
): Promise<Resp> {
  for (let hops = 0; hops < 10; hops++) {
    const resp: Resp = await fetch(url, {
      method, headers, body, redirect: "manual",
      // @ts-ignore needed for streamed request bodies on some runtimes
      duplex: body ? "half" : undefined,
    });
    if (resp.status > 300 && resp.status < 400 && resp.status !== 304) {
      const location = resp.headers.get("location");
      if (location) {
        const abs = new URL(location, url).href;
        const m = abs.match(TS_URL);
        const m2 = url.match(TS_URL);
        // Same archived URL with a different timestamp: follow internally.
        if (m && m2 && m[2] === m2[2]) { url = abs; continue; }
        if (m) { resp.location = m[2]; resp.ts = m[1]; }
        if (noHttps && abs.startsWith("https://")) { url = abs; continue; }
      }
    }
    return resp;
  }
  throw new Error("too many redirects");
}

function addCORSHeaders(h: Headers, origin: string | null, resp: Response) {
  if (!origin) return; // not a CORS request
  const expose = ["x-redirect-status", "x-redirect-statusText", "X-Proxy-Set-Cookie", "x-orig-location", "x-orig-ts"];
  h.set("Access-Control-Allow-Origin", origin);
  h.set("Access-Control-Allow-Credentials", "true");
  h.append("Vary", "Origin");
  for (const name of resp.headers.keys()) {
    if (!["transfer-encoding", "content-encoding"].includes(name)) expose.push(name);
  }
  h.set("Access-Control-Expose-Headers", expose.join(","));
}

function handleOptions(request: Request, origin: string | null): Response {
  const method = request.headers.get("Access-Control-Request-Method");
  const reqHeaders = request.headers.get("Access-Control-Request-Headers");
  if (origin && method && reqHeaders !== null) {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Methods": method,
        "Access-Control-Allow-Headers": reqHeaders,
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin",
      },
    });
  }
  return new Response(null, { status: 204, headers: { Allow: "GET, HEAD, POST, OPTIONS" } });
}

function json(obj: unknown, status: number): Response {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
}
