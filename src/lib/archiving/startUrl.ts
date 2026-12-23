import { START_URL_MAX_LENGTH } from "./archiveLimits";

export { START_URL_MAX_LENGTH };

export type StartUrlError = "empty" | "too-long" | "invalid" | "scheme";
export type StartUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: StartUrlError };

/**
 * Validates the start URL typed by the user. The input is trimmed first, then
 * checked in order: empty, longer than 2048 UTF-16 code units, unparseable,
 * scheme other than http/https. Pure: no DOM, network or worker access.
 */
export function validateStartUrl(input: string): StartUrlResult {
  const url = input.trim();
  if (url.length === 0) return { ok: false, reason: "empty" };
  if (url.length > START_URL_MAX_LENGTH) return { ok: false, reason: "too-long" };

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "invalid" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "scheme" };
  }
  return { ok: true, url };
}

export function startUrlErrorMessage(reason: StartUrlError): string {
  switch (reason) {
    case "empty":
      return "Enter the URL of the page to archive.";
    case "too-long":
      return `The URL is too long. It can have at most ${START_URL_MAX_LENGTH} characters.`;
    case "invalid":
      return "This is not a valid URL. Enter a full address such as https://example.com/.";
    case "scheme":
      return "Only http:// and https:// URLs can be archived.";
  }
}
