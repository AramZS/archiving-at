export type ProxyConfig = { ok: true; prefix: string } | { ok: false; error: string };

const REQUIRED_FORM = "VITE_CORS_PROXY_PREFIX must be an https:// URL ending in /";

/**
 * Resolves the CORS proxy prefix. Unset, null, empty and whitespace-only values
 * give `fallback`. Any other value must parse as a URL, start with `https://`
 * and end with `/`; it is then returned unmodified. An invalid value is an
 * error and never falls back.
 *
 * This module does not import `config.ts`, so the default URL lives in one place.
 */
export function resolveCorsProxy(
  raw: string | undefined | null,
  fallback?: string,
): ProxyConfig {
  if (raw === undefined || raw === null || raw.trim() === "") {
    if (fallback === undefined) {
      return { ok: false, error: `No CORS proxy is configured. ${REQUIRED_FORM}.` };
    }
    return { ok: true, prefix: fallback };
  }

  let parsable = true;
  try {
    new URL(raw);
  } catch {
    parsable = false;
  }

  if (!parsable || !raw.startsWith("https://") || !raw.endsWith("/")) {
    return { ok: false, error: `Invalid configuration: ${REQUIRED_FORM}.` };
  }
  return { ok: true, prefix: raw };
}
