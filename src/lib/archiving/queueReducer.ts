import type { ArchivedPage, EntryStatus, QueueEntry, QueueState } from "./types";

export type QueueAction =
  | { type: "load"; pages: ArchivedPage[] }
  | { type: "markUploaded"; recordUri: string }
  | { type: "skip" }
  | { type: "selectNext" };

export function initialQueue(): QueueState {
  return { entries: [], currentIndex: null };
}

/**
 * First pending index after `from`, then wrapping to the start (including
 * `from` itself). `null` when nothing is pending. `from = null` searches from 0.
 */
export function nextPendingIndex(entries: QueueEntry[], from: number | null): number | null {
  const start = from === null ? 0 : from + 1;
  for (let i = start; i < entries.length; i++) {
    if (entries[i].status === "pending") return i;
  }
  if (from !== null) {
    const end = Math.min(from, entries.length - 1);
    for (let i = 0; i <= end; i++) {
      if (entries[i].status === "pending") return i;
    }
  }
  return null;
}

function complete(
  state: QueueState,
  status: EntryStatus,
  recordUri: string | null,
): QueueState {
  const index = state.currentIndex;
  if (index === null) return state;
  const current = state.entries[index];
  if (!current || current.status !== "pending") return state;
  const entries = state.entries.map((entry, i) =>
    i === index ? { ...entry, status, recordUri } : entry,
  );
  return { entries, currentIndex: nextPendingIndex(entries, index) };
}

export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  switch (action.type) {
    case "load": {
      const entries: QueueEntry[] = action.pages
        .filter((page) => typeof page.id === "string" && page.id !== "")
        .map((page) => ({ page, status: "pending", recordUri: null }));
      return { entries, currentIndex: entries.length > 0 ? 0 : null };
    }
    case "markUploaded":
      return complete(state, "uploaded", action.recordUri);
    case "skip":
      return complete(state, "skipped", null);
    case "selectNext": {
      const currentIndex = nextPendingIndex(state.entries, state.currentIndex);
      return currentIndex === state.currentIndex ? state : { ...state, currentIndex };
    }
  }
}

export function progressLabel(state: QueueState): string | null {
  if (state.currentIndex === null) return null;
  return `${state.currentIndex + 1} of ${state.entries.length}`;
}

export function summarize(state: QueueState): {
  uploaded: number;
  skipped: number;
  pending: number;
  total: number;
  recordUris: string[];
} {
  let uploaded = 0;
  let skipped = 0;
  let pending = 0;
  const recordUris: string[] = [];
  for (const entry of state.entries) {
    if (entry.status === "uploaded") {
      uploaded++;
      if (entry.recordUri !== null) recordUris.push(entry.recordUri);
    } else if (entry.status === "skipped") {
      skipped++;
    } else {
      pending++;
    }
  }
  return { uploaded, skipped, pending, total: state.entries.length, recordUris };
}
