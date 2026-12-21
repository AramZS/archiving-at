export type RecorderErrorType = "live-proxy-url-error" | "rate-limited" | "post-request-failed";

const MSG_LOGIN = "Logging in to a site or using social media is not supported.";
const MSG_RATE_LIMITED = "The site is rate limiting requests. Try again later.";
const MSG_BLOCKED = "The site blocked the request.";
const MSG_DOWN = "The site may be down or the URL may be invalid.";
const MSG_OTHER = "The page could not be loaded.";

/** Maps a recorder error event to a user-facing message. Pure and total. */
export function recorderErrorMessage(type: RecorderErrorType, status?: unknown): string {
  if (type === "post-request-failed") return MSG_LOGIN;
  if (type === "rate-limited") return MSG_RATE_LIMITED;
  if (type === "live-proxy-url-error" && typeof status === "number") {
    if (status === 403) return MSG_BLOCKED;
    if (status === 429) return MSG_RATE_LIMITED;
    if (Number.isInteger(status) && status >= 501 && status <= 599) return MSG_DOWN;
  }
  return MSG_OTHER;
}
