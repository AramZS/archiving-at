import {
  ARCHIVE_MAX_BYTES,
  DOWNLOAD_TIMEOUT_MS,
  LIST_TIMEOUT_MS,
} from "./archiveLimits";
import { parsePageList } from "./pageMapper";
import type { ArchivedPage } from "./types";

export type RecorderApiErrorKind =
  | "no-frame"
  | "http"
  | "network"
  | "timeout"
  | "too-large";

export class RecorderApiError extends Error {
  kind: RecorderApiErrorKind;
  status?: number;

  constructor(kind: RecorderApiErrorKind, message?: string, status?: number) {
    super(message ?? `Recorder API error: ${kind}`);
    this.name = "RecorderApiError";
    this.kind = kind;
    this.status = status;
  }
}

export interface RecorderApi {
  listPages(coll: string): Promise<ArchivedPage[]>;
  downloadPageWacz(coll: string, page: ArchivedPage): Promise<Blob>;
  deleteCollection(coll: string): Promise<void>;
}

export type RecorderApiFactory = (getFrame: () => Window | null) => RecorderApi;

/**
 * Runs `work` with an abort signal from the frame's own AbortController.
 * After `ms` the signal is aborted and the call rejects with a `timeout`
 * error, even if `work` ignores the signal.
 */
async function withTimeout<T>(
  frame: Window,
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const Controller: typeof AbortController =
    (frame as unknown as { AbortController?: typeof AbortController })
      .AbortController ?? AbortController;
  const controller = new Controller();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new RecorderApiError("timeout", "The request timed out"));
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), timeout]);
  } catch (err) {
    if (err instanceof RecorderApiError) throw err;
    if (timedOut) throw new RecorderApiError("timeout", "The request timed out");
    throw new RecorderApiError(
      "network",
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    clearTimeout(timer);
  }
}

async function request(
  frame: Window,
  url: string,
  signal: AbortSignal,
  init: RequestInit = {},
): Promise<Response> {
  const response = await frame.fetch(url, { ...init, signal });
  if (!response.ok) {
    throw new RecorderApiError(
      "http",
      `Request failed with status ${response.status}`,
      response.status,
    );
  }
  return response;
}

async function readCapped(response: Response, maxBytes: number): Promise<Blob> {
  const body = response.body;
  if (!body) {
    const blob = await response.blob();
    if (blob.size > maxBytes) throw new RecorderApiError("too-large");
    return new Blob([blob], { type: "application/wacz" });
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel failures
      }
      throw new RecorderApiError(
        "too-large",
        "The archive exceeds the size limit",
      );
    }
    chunks.push(value);
  }
  return new Blob(chunks as BlobPart[], { type: "application/wacz" });
}

export const createFrameRecorderApi: RecorderApiFactory = (getFrame) => {
  const requireFrame = (): Window => {
    const frame = getFrame();
    if (!frame) {
      throw new RecorderApiError("no-frame", "The recorder frame is not available");
    }
    return frame;
  };

  return {
    async listPages(coll) {
      const frame = requireFrame();
      return withTimeout(frame, LIST_TIMEOUT_MS, async (signal) => {
        const response = await request(
          frame,
          `./w/api/c/${coll}?all=1`,
          signal,
        );
        return parsePageList(await response.json());
      });
    },

    async downloadPageWacz(coll, page) {
      const frame = requireFrame();
      return withTimeout(frame, DOWNLOAD_TIMEOUT_MS, async (signal) => {
        const response = await request(
          frame,
          `./w/api/c/${coll}/dl?format=wacz&pages=${encodeURIComponent(page.id)}`,
          signal,
        );
        return readCapped(response, ARCHIVE_MAX_BYTES);
      });
    },

    async deleteCollection(coll) {
      try {
        const frame = getFrame();
        if (!frame) return;
        await withTimeout(frame, LIST_TIMEOUT_MS, (signal) =>
          request(frame, `./w/api/c/${coll}`, signal, { method: "DELETE" }),
        );
      } catch {
        // best effort
      }
    },
  };
};
