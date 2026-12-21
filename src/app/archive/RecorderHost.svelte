<script lang="ts">
  import { onMount } from "svelte";
  import type { RecorderErrorType } from "../../lib/archiving/recorderErrors";
  import { RECORDING_SCOPE } from "../../lib/archiving/recordingScope";
  import { waitForRecordingWorker } from "../../lib/archiving/recorderLoader";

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
    /** Called if the Recording_Worker never becomes active. */
    onWorkerError?: (message: string) => void;
    /** Resolves when the Recording_Worker is active. Injectable for tests. */
    waitForWorker?: () => Promise<void>;
  };

  let {
    coll,
    url,
    proxyPrefix,
    onPageLoaded,
    onFinish,
    onProxyError,
    onWorkerError = (message: string) => console.error(message),
    waitForWorker = () => waitForRecordingWorker(navigator.serviceWorker),
  }: Props = $props();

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

    // The element renders its iframe only once `inited` is true. Its own
    // registration (via register-service-worker) waits for the window `load`
    // event, which has already fired because this script is loaded on demand,
    // so it never sets `inited`. ArchiverView has already registered the
    // Recording_Worker; mark the element ready once that worker is active.
    let disposed = false;
    waitForWorker().then(
      () => {
        if (!disposed) element.inited = true;
      },
      (err: unknown) => {
        if (!disposed) onWorkerError(err instanceof Error ? err.message : String(err));
      },
    );

    return () => {
      disposed = true;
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

<style>
  /* The recorder element's own styles set its height to 100% of its parent,
     so the parent needs a definite height or the iframe is 0px tall. */
  .recorder-host {
    height: 70vh;
    min-height: 480px;
  }
</style>
