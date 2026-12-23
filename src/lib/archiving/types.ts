export interface ArchivedPage {
  /** Non-empty page id from the Recording_Worker. */
  id: string;
  /** Empty string if the worker returned none. */
  url: string;
  title?: string;
  /** Epoch milliseconds from the list API; an ISO string is tolerated. */
  ts?: number | string;
}

export interface Prefill {
  title: string;
  /** Exactly one item. */
  sameAs: string[];
  /** RFC 3339 UTC, e.g. 2024-05-01T12:30:45.123Z */
  archiveDateCreatedAt: string;
  archiveFile: File;
}

export type EntryStatus = "pending" | "uploaded" | "skipped";

export interface QueueEntry {
  page: ArchivedPage;
  status: EntryStatus;
  recordUri: string | null;
}

export interface QueueState {
  entries: QueueEntry[];
  currentIndex: number | null;
}
