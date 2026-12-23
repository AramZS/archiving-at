export const RECORDER_ASSET_BASE = "/recorder/";
export const RECORDER_SCRIPT_URL = "/recorder/awp-ui.js";
export const RECORDING_SCOPE = "/recorder/replay/";
export const RECORDING_SW_URL = "/recorder/replay/sw.js?serveIndex=1";
export const EXISTING_REPLAY_SCOPES = ["/replay/", "/view/replay/"] as const;

/**
 * True when the scopes are equal or one is a prefix of the other.
 * All scopes end in `/`, so a plain prefix test respects path-segment boundaries.
 */
export function scopesOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(b) || b.startsWith(a);
}
