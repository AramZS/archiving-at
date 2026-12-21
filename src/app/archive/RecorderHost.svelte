<script lang="ts">
  import { onMount } from "svelte";
  import type { RecorderErrorType } from "../../lib/archiving/recorderErrors";
  import { RECORDING_SCOPE } from "../../lib/archiving/recordingScope";

  /**
   * Whether the recorder writes `#url=...` into the SPA location.
   * Off by default; set to `true` to enable the documented fallback.
   */
  const RECORDER_DEEP_LINK = false;

  type Props = {
    coll: string;
    url: string;
    proxyPrefix: string;
    onPageLoaded: () => void;
    onFinish: () => void;
    onProxyError: (type: RecorderErrorType, status?: unknown) => void;
  };

  let { coll, url, proxyPrefix, onPageLoaded, onFinish, onProxyError }: Props = $props();

  let container: HTMLDivElement;
  let el: (HTMLElement & { renderRoot?: ParentNode }) | null = null;

  /** Returns the recorder iframe's window, or null when it is not rendered yet. */
  export function getFrameWindow(): Window | null {
    const root = el?.renderRoot;
    const iframe = root?.querySelector("iframe");
    return iframe?.contentWindow ?? null;
  }

  onMount(() => {
    const element = document.createElement("archive-web-page") as HTMLElement & Record<string, unknown>;
    // Properties, not attributes, so Lit's lower-cased attribute names cannot mismatch.
    element.proxyPrefix = proxyPrefix;
    element.coll = coll;
    element.url = url;
    element.replaybase = RECORDING_SCOPE;
    element.sandbox = true;
    element.deepLink = RECORDER_DEEP_LINK;
    el = element;

    const handleFinish = () => onFinish();
    const handlePageLoading = (event: Event) => {
      const detail = (event as CustomEvent<{ loading?: boolean }>).detail;
      if (detail?.loading === false) onPageLoaded();
    };
    const handleProxyError = (event: Event) => {
      const detail = (event as CustomEvent<{ status?: unknown }>).detail;
      onProxyError("live-proxy-url-error", detail?.status);
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== location.origin) return;
      if (!event.source || event.source !== getFrameWindow()) return;
      const type = (event.data as { type?: unknown } | null)?.type;
      if (type === "rate-limited" || type === "post-request-failed") onProxyError(type);
    };

    element.addEventListener("awp-finish", handleFinish);
    element.addEventListener("rwp-page-loading", handlePageLoading);
    element.addEventListener("live-proxy-url-error", handleProxyError);
    window.addEventListener("message", handleMessage);

    container.appendChild(element);

    return () => {
      element.removeEventListener("awp-finish", handleFinish);
      element.removeEventListener("rwp-page-loading", handlePageLoading);
      element.removeEventListener("live-proxy-url-error", handleProxyError);
      window.removeEventListener("message", handleMessage);
      element.remove();
      el = null;
    };
  });
</script>

<div class="recorder-host" bind:this={container}></div>
