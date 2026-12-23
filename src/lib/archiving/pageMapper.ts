import type { ArchivedPage, Prefill } from "./types";

const MAX_TITLE_GRAPHEMES = 500;
const MAX_TITLE_BYTES = 5000;
const MAX_HOST_LENGTH = 100;
/** 0001-01-01T00:00:00.000Z */
const MIN_MS = -62135596800000;
/** 9998-12-31T23:59:59.999Z */
const MAX_MS = 253370764799999;

const encoder = new TextEncoder();

export function parsePageList(json: unknown): ArchivedPage[] {
  if (typeof json !== "object" || json === null) return [];
  const pages = (json as { pages?: unknown }).pages;
  if (!Array.isArray(pages)) return [];
  const result: ArchivedPage[] = [];
  for (const raw of pages) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.id !== "string" || entry.id === "") continue;
    const page: ArchivedPage = {
      id: entry.id,
      url: typeof entry.url === "string" ? entry.url : "",
      title: typeof entry.title === "string" ? entry.title : undefined,
    };
    if (typeof entry.ts === "number" || typeof entry.ts === "string") {
      page.ts = entry.ts;
    }
    result.push(page);
  }
  return result;
}

export function truncateGraphemes(
  text: string,
  maxGraphemes: number,
  maxBytes: number,
): string {
  // Intl.Segmenter is not in the ES2020 lib typings used by tsconfig.json.
  const SegmenterCtor = (
    Intl as unknown as {
      Segmenter: new (
        locale?: string,
        options?: { granularity: "grapheme" },
      ) => { segment(input: string): Iterable<{ segment: string }> };
    }
  ).Segmenter;
  const segmenter = new SegmenterCtor(undefined, { granularity: "grapheme" });
  let out = "";
  let count = 0;
  let bytes = 0;
  for (const { segment } of segmenter.segment(text)) {
    const size = encoder.encode(segment).length;
    if (count + 1 > maxGraphemes || bytes + size > maxBytes) break;
    out += segment;
    count += 1;
    bytes += size;
  }
  return out;
}

export function pageTitle(page: ArchivedPage): string {
  const title = truncateGraphemes(
    page.title ?? "",
    MAX_TITLE_GRAPHEMES,
    MAX_TITLE_BYTES,
  );
  if (title.trim() !== "") return title;
  return truncateGraphemes(page.url, MAX_TITLE_GRAPHEMES, MAX_TITLE_BYTES);
}

export function sameAsFor(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

export function archiveDateFor(ts: unknown, fallback: Date): string {
  let ms: number | undefined;
  if (typeof ts === "number") {
    ms = ts;
  } else if (typeof ts === "string") {
    ms = Date.parse(ts);
  }
  if (
    ms !== undefined &&
    Number.isFinite(ms) &&
    ms >= MIN_MS &&
    ms <= MAX_MS
  ) {
    return new Date(ms).toISOString();
  }
  const fb = fallback.getTime();
  const clamped = Number.isNaN(fb) ? MIN_MS : Math.min(Math.max(fb, MIN_MS), MAX_MS);
  return new Date(clamped).toISOString();
}
function hostSegment(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  host = host
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/\.{2,}/g, ".")
    .slice(0, MAX_HOST_LENGTH)
    .replace(/^[^a-z0-9]+/, "");
  return host === "" ? "page" : host;
}

export function waczFileName(
  page: ArchivedPage,
  archiveDateIso: string,
): string {
  let date = new Date(archiveDateIso);
  if (Number.isNaN(date.getTime())) date = new Date(0);
  const stamp = date
    .toISOString()
    .replace(/\.\d+Z$/, "Z")
    .replace(/[-:]/g, "");
  return `${hostSegment(page.url)}-${stamp}.wacz`;
}

export function mapPageToPrefill(
  page: ArchivedPage,
  file: File,
  createdAt: Date,
): Prefill {
  return {
    title: pageTitle(page),
    sameAs: [sameAsFor(page.url)],
    archiveDateCreatedAt: archiveDateFor(page.ts, createdAt),
    archiveFile: file,
  };
}
