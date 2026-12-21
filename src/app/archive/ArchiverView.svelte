<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { Component } from "svelte";
  import type { OAuthSession } from "@atproto/oauth-client-browser";
  import UploadForm from "../../components/UploadForm.svelte";
  import RecorderHost from "./RecorderHost.svelte";
  import { corsProxyConfig } from "../../lib/archiving/config";
  import type { ProxyConfig } from "../../lib/archiving/corsProxy";
  import { generateCollId } from "../../lib/archiving/collId";
  import { validateStartUrl, startUrlErrorMessage } from "../../lib/archiving/startUrl";
  import { recorderErrorMessage } from "../../lib/archiving/recorderErrors";
  import type { RecorderErrorType } from "../../lib/archiving/recorderErrors";
  import {
    createFrameRecorderApi,
    RecorderApiError,
  } from "../../lib/archiving/recorderApi";
  import type { RecorderApiFactory } from "../../lib/archiving/recorderApi";
  import {
    ensureRecorderLoaded,
    registerRecordingWorker,
  } from "../../lib/archiving/recorderLoader";
  import {
    archiveDateFor,
    mapPageToPrefill,
    waczFileName,
  } from "../../lib/archiving/pageMapper";
  import {
    initialQueue,
    progressLabel,
    queueReducer,
    summarize,
  } from "../../lib/archiving/queueReducer";
  import type { QueueAction } from "../../lib/archiving/queueReducer";
  import type { ArchivedPage, QueueState } from "../../lib/archiving/types";

  interface RecorderProps {
    coll: string;
    url: string;
    proxyPrefix: string;
    onPageLoaded: () => void;
    onFinish: () => void;
    onProxyError: (type: RecorderErrorType, status?: unknown) => void;
    onWorkerError?: (message: string) => void;
  }
  interface RecorderExports {
    getFrameWindow: () => Window | null;
  }

  type Phase =
    | "configError"
    | "preparing"
    | "failed"
    | "start"
    | "recording"
    | "finishing"
    | "listError"
    | "empty"
    | "queue"
    | "summary";

  type DownloadState = "idle" | "downloading" | "ready" | "failed" | "too-large";

  interface Props {
    session: OAuthSession;
    navigate: (to: string) => void;
    createApi?: RecorderApiFactory;
    Recorder?: Component<RecorderProps, RecorderExports>;
    proxy?: ProxyConfig;
    prepare?: () => Promise<void>;
    now?: () => Date;
  }

  let {
    session,
    navigate,
    createApi = createFrameRecorderApi,
    Recorder = RecorderHost as unknown as Component<RecorderProps, RecorderExports>,
    proxy = corsProxyConfig,
    prepare = async () => {
      await ensureRecorderLoaded();
      await registerRecordingWorker(
        typeof navigator !== "undefined" ? navigator.serviceWorker : undefined,
      );
    },
    now = () => new Date(),
  }: Props = $props();

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  // svelte-ignore state_referenced_locally
  let phase = $state<Phase>(proxy.ok ? "preparing" : "configError");
  let prepareError = $state<string | null>(null);

  let startText = $state("");
  let startError = $state<string | null>(null);
  let startUrl = $state("");
  let pendingDiscard = $state<string | null>(null);

  let coll = $state<string | null>(null);
  const usedColls = new Set<string>();

  let pages = $state<ArchivedPage[]>([]);
  let recorderMessage = $state<string | null>(null);
  let listErrorMessage = $state<string | null>(null);

  let queue = $state<QueueState>(initialQueue());
  let files = $state<Record<string, { file: File; createdAt: Date }>>({});
  let download = $state<DownloadState>("idle");
  let downloadError = $state<string | null>(null);
  let uploadedUris = $state<string[]>([]);

  let recorderRef = $state<RecorderExports | undefined>();
  // Kept so best-effort cleanup still has a frame while the host is torn down.
  let lastFrame: Window | null = null;

  // svelte-ignore state_referenced_locally
  const api = createApi(() => {
    const frame = recorderRef?.getFrameWindow?.() ?? null;
    if (frame) lastFrame = frame;
    return frame ?? lastFrame;
  });

  let listRequestId = 0;
  let downloadToken = 0;

  const currentEntry = $derived(
    queue.currentIndex === null ? null : (queue.entries[queue.currentIndex] ?? null),
  );
  const summary = $derived(summarize(queue));
  const recorderVisible = $derived(phase === "start" || phase === "recording");
  const hasUnsavedWork = $derived(
    (phase === "recording" && pages.length > 0) ||
      ((phase === "finishing" || phase === "listError") && coll !== null) ||
      (phase === "queue" && summary.pending > 0),
  );

  // ---------------------------------------------------------------------------
  // Mount: load the recorder
  // ---------------------------------------------------------------------------

  onMount(() => {
    if (!proxy.ok) return;
    let cancelled = false;
    prepare().then(
      () => {
        if (!cancelled && phase === "preparing") phase = "start";
      },
      (err: unknown) => {
        if (cancelled) return;
        prepareError = err instanceof Error ? err.message : String(err);
        phase = "failed";
      },
    );
    return () => {
      cancelled = true;
      if (coll !== null) void api.deleteCollection(coll);
    };
  });

  // ---------------------------------------------------------------------------
  // Unsaved work guard
  // ---------------------------------------------------------------------------

  $effect(() => {
    if (!hasUnsavedWork) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  });

  // ---------------------------------------------------------------------------
  // Starting a recording
  // ---------------------------------------------------------------------------

  function begin(url: string) {
    const id = generateCollId(
      () => crypto.getRandomValues(new Uint8Array(16)),
      usedColls,
    );
    usedColls.add(id);
    pages = [];
    recorderMessage = null;
    listErrorMessage = null;
    queue = initialQueue();
    files = {};
    uploadedUris = [];
    startUrl = url;
    coll = id;
    phase = "recording";
  }

  function handleStart(event: SubmitEvent) {
    event.preventDefault();
    const result = validateStartUrl(startText);
    if (!result.ok) {
      startError = startUrlErrorMessage(result.reason);
      return;
    }
    startError = null;
    if (coll !== null) {
      pendingDiscard = result.url;
      return;
    }
    begin(result.url);
  }

  async function confirmDiscard() {
    const url = pendingDiscard;
    if (url === null) return;
    pendingDiscard = null;
    if (coll !== null) await api.deleteCollection(coll);
    begin(url);
  }

  function cancelDiscard() {
    pendingDiscard = null;
  }

  async function startNewArchive() {
    const old = coll;
    if (old !== null) await api.deleteCollection(old);
    coll = null;
    pages = [];
    queue = initialQueue();
    files = {};
    download = "idle";
    downloadError = null;
    uploadedUris = [];
    recorderMessage = null;
    listErrorMessage = null;
    pendingDiscard = null;
    startError = null;
    phase = "start";
  }

  // ---------------------------------------------------------------------------
  // Recording feedback
  // ---------------------------------------------------------------------------

  async function refreshPages() {
    const current = coll;
    if (current === null) return;
    const requestId = ++listRequestId;
    try {
      const list = await api.listPages(current);
      if (requestId === listRequestId && current === coll) pages = list;
    } catch {
      // The list is only informational while recording; the finish step reports failures.
    }
  }

  function handleProxyError(type: RecorderErrorType, status?: unknown) {
    recorderMessage = recorderErrorMessage(type, status);
  }

  function handleWorkerError(message: string) {
    recorderMessage = `The recorder could not start: ${message}`;
  }

  // ---------------------------------------------------------------------------
  // Finish
  // ---------------------------------------------------------------------------

  async function finish() {
    const current = coll;
    if (current === null) return;
    phase = "finishing";
    listErrorMessage = null;
    const requestId = ++listRequestId;
    try {
      const list = await api.listPages(current);
      if (requestId !== listRequestId || current !== coll) return;
      pages = list;
      const loaded = queueReducer(initialQueue(), { type: "load", pages: list });
      if (loaded.entries.length === 0) {
        queue = loaded;
        phase = "empty";
        return;
      }
      queue = loaded;
      download = "idle";
      phase = "queue";
    } catch (err) {
      if (requestId !== listRequestId || current !== coll) return;
      listErrorMessage = errorText(err);
      phase = "listError";
    }
  }

  function errorText(err: unknown): string {
    if (err instanceof RecorderApiError) {
      if (err.kind === "timeout") return "The request timed out.";
      if (err.kind === "http") return `The recorder answered with status ${err.status ?? "unknown"}.`;
      if (err.kind === "no-frame") return "The recorder frame is not available.";
    }
    return err instanceof Error ? err.message : String(err);
  }

  // ---------------------------------------------------------------------------
  // Queue
  // ---------------------------------------------------------------------------

  function dispatch(action: QueueAction) {
    queue = queueReducer(queue, action);
    download = "idle";
    downloadError = null;
    if (queue.currentIndex === null) phase = "summary";
  }

  async function runDownload(page: ArchivedPage) {
    const current = coll;
    if (current === null) return;
    const token = ++downloadToken;
    download = "downloading";
    downloadError = null;
    try {
      const blob = await api.downloadPageWacz(current, page);
      if (token !== downloadToken) return;
      const createdAt = now();
      const file = new File([blob], waczFileName(page, archiveDateFor(page.ts, createdAt)), {
        type: "application/wacz",
      });
      files = { ...files, [page.id]: { file, createdAt } };
      download = "ready";
    } catch (err) {
      if (token !== downloadToken) return;
      if (err instanceof RecorderApiError && err.kind === "too-large") {
        download = "too-large";
        downloadError = "This page exceeds the archive size limit and cannot be uploaded.";
      } else {
        download = "failed";
        downloadError = `Downloading this page failed: ${errorText(err)}`;
      }
    }
  }

  // Download the current entry once whenever it changes and no file is cached.
  $effect(() => {
    if (phase !== "queue" || currentEntry === null) return;
    const page = currentEntry.page;
    untrack(() => {
      if (files[page.id]) {
        download = "ready";
      } else {
        void runDownload(page);
      }
    });
  });

  function dropFile(id: string) {
    const { [id]: _removed, ...rest } = files;
    files = rest;
  }

  function handleUploaded(id: string, uri: string) {
    uploadedUris = [...uploadedUris, uri];
    dropFile(id);
    dispatch({ type: "markUploaded", recordUri: uri });
  }

  function handleSkip(id: string) {
    downloadToken++;
    dropFile(id);
    dispatch({ type: "skip" });
  }
</script>

<main class="center">
  <div class="card">
    <h1>Archive a website</h1>

    {#if phase !== "summary"}
      <button type="button" class="home" onclick={() => navigate("/")}>Home</button>
    {/if}

    {#if phase === "configError"}
      <p class="error" role="alert">
        {proxy.ok ? "" : proxy.error}
      </p>
    {:else if phase === "preparing"}
      <p class="status">Loading the recorder…</p>
    {:else if phase === "failed"}
      <p class="error" role="alert">The recorder could not start: {prepareError}</p>
    {/if}

    {#if phase === "start" || phase === "recording"}
      <form class="start-form" onsubmit={handleStart}>
        <label for="start-url">Start URL</label>
        <input
          id="start-url"
          type="text"
          maxlength="2048"
          placeholder="https://example.com"
          bind:value={startText}
        />
        {#if startError}
          <p class="error field-error" role="alert">{startError}</p>
        {/if}
        <button type="submit">{coll === null ? "Start archiving" : "Start a new recording"}</button>
      </form>

      {#if pendingDiscard !== null}
        <div class="confirm" role="alertdialog" aria-label="Discard the previous recording">
          <p>The previous recording will be discarded. Continue?</p>
          <button type="button" onclick={confirmDiscard}>Discard and start</button>
          <button type="button" onclick={cancelDiscard}>Cancel</button>
        </div>
      {/if}
    {/if}

    {#if phase === "recording"}
      <section class="pages" aria-live="polite">
        <h2>Archived pages: {pages.length}</h2>
        {#if pages.length > 0}
          <ul>
            {#each pages as page (page.id)}
              <li>{page.url || page.id}</li>
            {/each}
          </ul>
        {/if}
        {#if recorderMessage}
          <p class="error" role="alert">{recorderMessage}</p>
        {/if}
      </section>
    {/if}

    {#if coll !== null && proxy.ok}
      <div class="recorder" hidden={!recorderVisible}>
        {#key coll}
          <Recorder
            bind:this={recorderRef}
            {coll}
            url={startUrl}
            proxyPrefix={proxy.prefix}
            onPageLoaded={refreshPages}
            onFinish={finish}
            onProxyError={handleProxyError}
            onWorkerError={handleWorkerError}
          />
        {/key}
      </div>
    {/if}

    {#if phase === "finishing"}
      <p class="status">Collecting the archived pages…</p>
    {:else if phase === "listError"}
      <p class="error" role="alert">The list of archived pages could not be loaded: {listErrorMessage}</p>
      <button type="button" onclick={finish}>Retry</button>
      <button type="button" onclick={startNewArchive}>Start a new archive</button>
    {:else if phase === "empty"}
      <p class="status">Nothing was archived.</p>
      <button type="button" onclick={startNewArchive}>Start a new archive</button>
    {/if}

    {#if phase === "queue" && currentEntry}
      {@const entry = currentEntry}
      {@const cached = files[entry.page.id]}
      <section class="queue">
        <p class="progress">{progressLabel(queue)}</p>
        <p class="page-url">{entry.page.url || entry.page.id}</p>

        {#if uploadedUris.length > 0}
          <ul class="uploaded">
            {#each uploadedUris as uri (uri)}
              <li>Uploaded: <code>{uri}</code></li>
            {/each}
          </ul>
        {/if}

        {#if download === "downloading"}
          <p class="status">Downloading this page…</p>
        {:else if download === "failed"}
          <p class="error" role="alert">{downloadError}</p>
          <button type="button" onclick={() => runDownload(entry.page)}>Retry</button>
          <button type="button" onclick={() => handleSkip(entry.page.id)}>Skip this page</button>
        {:else if download === "too-large"}
          <p class="error" role="alert">{downloadError}</p>
          <button type="button" onclick={() => handleSkip(entry.page.id)}>Skip this page</button>
        {:else if download === "ready" && cached}
          {#key entry.page.id}
            <UploadForm
              {session}
              {navigate}
              prefill={{
                values: mapPageToPrefill(entry.page, cached.file, cached.createdAt),
                onUploaded: (uri: string) => handleUploaded(entry.page.id, uri),
                onSkip: () => handleSkip(entry.page.id),
              }}
            />
          {/key}
        {/if}
      </section>
    {/if}

    {#if phase === "summary"}
      <section class="summary">
        <h2>Summary</h2>
        <p>Uploaded: {summary.uploaded}</p>
        <p>Skipped: {summary.skipped}</p>
        {#if summary.recordUris.length > 0}
          <ul>
            {#each summary.recordUris as uri, i (i)}
              <li><code>{uri}</code></li>
            {/each}
          </ul>
        {/if}
        <button type="button" onclick={startNewArchive}>Start a new archive</button>
        <button type="button" onclick={() => navigate("/")}>Back to home</button>
      </section>
    {/if}
  </div>
</main>

<style>
  .center {
    display: grid;
    place-items: center;
    min-height: 100vh;
    padding: 1rem;
  }

  .card {
    width: 100%;
    max-width: 960px;
    padding: 2rem;
    border-radius: 12px;
    background: #ffffff;
    border: 1px solid #e5e7eb;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
  }

  h1 {
    margin: 0 0 1rem;
    font-size: 1.5rem;
  }

  h2 {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }

  .start-form {
    display: grid;
    gap: 0.5rem;
    margin: 1rem 0;
  }

  input {
    padding: 0.5rem;
    border: 1px solid #d1d5db;
    border-radius: 8px;
    font-size: 0.95rem;
  }

  button {
    padding: 0.5rem 1rem;
    border: 1px solid #e5e7eb;
    border-radius: 8px;
    background: #fff;
    color: #374151;
    font-size: 0.9rem;
    cursor: pointer;
  }

  button:hover {
    background: #f9fafb;
  }

  .error {
    margin: 0.5rem 0;
    color: #dc2626;
    font-size: 0.9rem;
  }

  .status,
  .progress {
    color: #6b7280;
    font-size: 0.9rem;
  }

  .pages ul,
  .uploaded,
  .summary ul {
    margin: 0.5rem 0;
    padding-left: 1.25rem;
    font-size: 0.85rem;
    word-break: break-all;
  }

  .page-url {
    word-break: break-all;
    font-size: 0.85rem;
  }

  .confirm {
    margin: 1rem 0;
    padding: 0.75rem;
    border: 1px solid #fcd34d;
    border-radius: 8px;
    background: #fffbeb;
  }

  .recorder {
    margin-top: 1rem;
    min-height: 480px;
  }

  .recorder[hidden] {
    display: none;
  }

  code {
    font-family: ui-monospace, monospace;
    word-break: break-all;
  }
</style>
