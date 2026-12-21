# Design Document: In-App Web Archiving

## Overview

A signed-in user presses "Archive a website" on the home page and reaches a new route, `/archive`. The route embeds the `<archive-web-page>` element from `@webrecorder/archivewebpage` 0.17.3, which records the browsing session in a service worker. When the user presses Finish, the App asks the service worker for the list of recorded pages, downloads one WACZ per page, and walks the user through the existing `UploadForm` once per page. Each form is pre-filled from the archive data. Submission reuses `uploadBlob`, `resolveStrongRef` and `createArchiveSession` unchanged.

The feature also fixes the date defect in the upload form. `UploadForm.svelte` sends the raw `datetime-local` value (for example `2024-01-01T10:00`) as `archiveDateCreatedAt` and `uploadedAt`. The lexicon declares both as `datetime`, which the [AT Protocol Lexicon spec](https://atproto.com/specs/lexicon) defines as a timestamp with a required time zone, an upper-case `T` separator, whole-second precision, and no `-00:00` offset. A pure `Date_Normalizer` converts the value to a UTC string ending in `Z` before submission, for `/upload` and for the new flow.

The feature also widens `isValidSameAsUri` so that `http://` entries are accepted next to `at://` and `https://` (Requirement 8.12). An archived `http` page can then be published without the user editing its URL. The change also reaches the record viewer, because `resolveOriginalUrl` in `archiveRecord.ts` uses the same function (Requirement 8.13).

### Design decisions

| Decision | Rationale |
|---|---|
| All new logic is pure TypeScript in `src/lib/` (`src/lib/archiving/*` and `src/lib/dateNormalizer.ts`). Svelte components only wire it to the DOM. | Meets Requirement 10.1 and lets property tests run in the existing Node-environment Vitest setup. |
| The Recording_Scope is `/recorder/replay/`. The recorder script is served at `/recorder/awp-ui.js`. | Does not equal, contain, or lie inside `/replay/` or `/view/replay/`. See finding F4 for why the scope must be set explicitly. |
| `isValidSameAsUri` accepts `http://` in addition to `at://` and `https://`. `archiveRecord.ts` is not edited. | Meets Requirements 8.12 and 8.13 and keeps Requirement 7.8 true for `http` and `https` pages. See finding F1. |
| The Recorder element is created imperatively and given an absolute `replaybase`. | The default `./replay/` resolves against the page URL and would become `/replay/` on `/archive`, the existing viewer's scope. |
| The recorder script is loaded through a loader that tolerates already-defined custom elements. | The App already loads `/replay/ui.js` on every page, and both bundles call `customElements.define` for the same tag names. See finding F3. |
| `UploadForm` gets one optional `prefill` prop. When it is absent the form takes the old code path. | Meets Requirement 8.7. |
| The Page_WACZ for each queue entry is downloaded lazily, one at a time, inside the recorder's iframe window. | The service worker only intercepts requests from clients inside its scope. See finding F5. |
| The Recording_Worker API is injected into `ArchiverView` as a factory prop. | Meets Requirement 10.2. Tests substitute a fake without patching globals. |

### Verified facts

These were checked against the installed packages, the read-only reference, and the current `src/` code. Items that differ from the requirements document are listed under "Design findings".

| Fact | Source |
|---|---|
| `RecordEmbed` (`<archive-web-page>`) has `proxyPrefix` and `archivePrefix` properties. It inherits `coll`, `url`, `replaybase`, `deepLink`, `sandbox` and others from `Embed`. Its constructor sets `replaybase = "./replay/"`, `replayfile = "record.html"`, and a random `coll`. | `@webrecorder/archivewebpage/src/ui/recordembed.ts`, `replaywebpage@2.5.8/src/embed.ts` |
| `Embed.doRegister` registers the worker at `replaybase + "sw.js?serveIndex=1"` with `scope = replaybase`. The iframe `src` is `replaybase + "record.html?..."`. `record.html` is served by the worker itself. | `replaywebpage/src/embed.ts`, `swmanager.ts`, `dist/embed/replay/sw.js` |
| `RecordEmbed` re-dispatches only `awp-finish` and `live-proxy-url-error` as element events. `Embed` re-dispatches `rwp-page-loading` and `rwp-url-change`. The messages `rate-limited` and `post-request-failed` are only relayed to the parent as `window` `message` events (`replay.ts` forwards every message that has a `type` to `window.parent`). | `recordembed.ts`, `embed.ts`, `replay.ts` lines 134 and 270, `wabac/src/liveproxy.ts` |
| The page-list and download endpoints live under the worker scope: `./w/api/c/<coll>?all=1` and `./w/api/c/<coll>/dl?format=wacz&pages=<ids>`. `pages=all` means every page. Otherwise the value is split on `,` and only resources whose `pageId` is in the list are written. The WACZ `pages/pages.jsonl` then contains only those pages, with `ts` as an ISO string. | `src/sw/api.ts` lines 105 to 124, `src/sw/downloader.ts` (`iterResources`, `generatePages`) |
| The WACZ `Content-Disposition` filename is `(filename \|\| "webarchive").split(".")[0] + ".wacz"`. The App therefore names the `File` itself and does not rely on the header. | `src/sw/downloader.ts` line 439 |
| `record.html` contains `<script src="ui.js">` (relative to the scope). `Embed.onLoad` injects `scriptSrc` into the iframe when the main element is not yet defined. `scriptSrc` is `document.currentScript.src` captured when the outer script ran. The outer script must therefore be a classic `<script src>`, not a module and not a dynamic `import()`. | `dist/embed/replay/sw.js`, `embed.ts` lines 17 and 494 |
| `dist/embed/ui.js` defines `fa-icon`, `wr-modal`, `rwp-embed-receipt`, `replay-web-page`, `archive-web-page` and 16 other tags. The existing `static/replay/ui.js` defines `fa-icon`, `wr-modal`, `replay-web-page` and others. `App.svelte` injects `/replay/ui.js` into `<head>` on every page. | grep of both bundles, `App.svelte` |
| The reference demo copies `dist/embed/ui.js` to `dist/awp-ui.js` and `dist/embed/replay/sw.js` to `dist/replay/sw.js`, and passes `proxyPrefix`, `sandbox="true"`, `coll` and `deepLink="true"`. It reads pages through `iframe.contentWindow.fetch("./w/api/c/<coll>?all=1")`. | `reference/create-archive-now/package.json` (`update-awp`), `src/archive-now.ts` |
| The reference listens to window messages without checking `event.source` or `event.origin`. | `src/archive-now.ts` `firstUpdated` |
| `RecordEmbed.deleteColl` runs `fetch("w/api/c/<coll>", {method:"DELETE"})` from the parent page on `beforeunload`. That URL is outside the worker scope, so it does not reach the worker. Collections are therefore not cleaned up automatically. | `recordembed.ts` |
| Before this feature, `isValidSameAsUri` accepted only `at://` and `https://` entries. It is called by `validateFormFields` and by `resolveOriginalUrl`. Tests that assert `http://` is rejected: `src/lib/validation.test.ts` (the example at line 38 and the property at lines 151 to 170, whose scheme set is `at://` and `https://`), `src/lib/archiveRecord.test.ts` (lines 94 to 106 and 116 to 118) and `src/app/view/RecordViewer.test.ts` (lines 181 to 197). `archiveRecord.test.ts` Property 3 compares `resolveOriginalUrl` with `isValidSameAsUri` directly and stays valid. `RecordViewer.svelte` shows the result of `resolveOriginalUrl` as the original URL. | `src/lib/validation.ts`, `src/lib/archiveRecord.ts`, the three test files |
| `validateFormFields` limits the title to 500 graphemes, requires a non-empty `archiveDateCreatedAt` and does not parse it, does not validate `uploadedAt`, and does not check `sameAs` length. The archive size limit is a private constant (`ARCHIVE_MAX_BYTES = 52_428_800`). | `src/lib/formValidation.ts` |
| The `at.archiving.session` lexicon sets `title` to `maxGraphemes: 500` and `maxLength: 5000`, and each `sameAs` item to `maxGraphemes: 128` and `maxLength: 1280`. | `lexicons/at/archiving/session.json` |
| Datetime rules: upper-case `T`, time zone required, `Z` preferred, `-00:00` disallowed, whole seconds required, optional fraction, years before 0 disallowed. | [atproto.com/specs/lexicon](https://atproto.com/specs/lexicon) |
| WACZ `pages.jsonl` entries carry `url`, `ts` (RFC 3339), and optional `id`, `title`, `size`. Both `datapackage.json` and `pages/pages.jsonl` must be present. | [WACZ 1.1.1](https://specs.webrecorder.net/wacz/1.1.1/) |
| The project has no DOM test environment. `node_modules` contains no `jsdom`, `happy-dom` or Testing Library. Existing tests do not mount components. Vitest is 4.1.4, Vite 8.0.8, Svelte 5.55.4. | `package.json`, `node_modules` |
| `server.historyApiFallback` in `vite.config.ts` is not a Vite option and has no effect. Vite's own SPA fallback serves `index.html` for unknown HTML requests in dev. Production uses `static/_redirects` (`/* /index.html 200`), where existing files win over the rewrite. | `vite.config.ts`, `static/_redirects` |

### Design findings and resolutions

Every finding is resolved. F1 and F11 were decided by the user, and F4 (a separate recorder scope) was confirmed by the user. F2 to F7, F12 and F13 were accepted as written. F8 to F10 are interpretations that the revised requirements now support.

| # | Finding | Resolution |
|---|---|---|
| F1 | Requirement 7.8 says a Prefill from a page with a valid `http` or `https` URL passes `validateFormFields`. Before this feature `isValidSameAsUri` rejected `http://`, and existing tests asserted that. Requirement 4.2 allows `http` start URLs. | Resolved by user decision: `isValidSameAsUri` accepts `at://`, `https://` and `http://`, each with at least one character after the scheme (Requirement 8.12). The Page_WACZ mapper does not rewrite the scheme. `validateFormFields` needs no code change. `resolveOriginalUrl` accepts `http://` entries on the same basis as `https://` (Requirement 8.13), so the record viewer can now return an `http://` original URL. The tests that assert the old rejection are updated (see Testing Strategy), and the property in Requirement 10.3 generates both `http` and `https` pages. |
| F2 | A page title can be longer than 500 graphemes, and a URL used as title can be too. Requirement 7.2 does not mention truncation, and 7.8 says the Prefill must always validate. | The Page_Mapper truncates the title to at most 500 graphemes and 5000 UTF-8 bytes. |
| F3 | The recorder bundle and the existing `/replay/ui.js` both call `customElements.define` for `fa-icon`, `wr-modal`, `replay-web-page` and others. In the recorder bundle `fa-icon` is defined first, so a second definition throws before `archive-web-page` is defined. Requirement 2.5 and 2.6 do not cover this. | `recorderLoader` waits briefly for the legacy script, then loads the recorder script with a temporary `customElements.define` guard that skips names that are already defined. |
| F4 | The Recorder default `replaybase="./replay/"` resolves against the page URL. On `/archive` it becomes `/replay/`, which is an Existing_Replay_Scope. | Confirmed by the user: the recorder's service worker has its own scope. Set `replaybase="/recorder/replay/"` explicitly. The worker script is emitted at `/recorder/replay/sw.js`. |
| F5 | `fetch("./w/api/...")` from the App's own window is not intercepted, because the App page is not controlled by the Recording_Worker. | All Recording_Worker calls use the Recorder iframe's `contentWindow.fetch`, as the reference does. |
| F6 | `datetime-local` inputs only accept `YYYY-MM-DDTHH:mm[:ss[.fff]]`. A Prefill holding an RFC 3339 string with `Z` (Requirement 7.4) would show as an empty field. | `UploadForm` converts the Prefill date with `toDatetimeLocal` for display and converts back with `normalizeDateTime` on submit. When the user has not edited the field, the original Prefill instant is submitted unchanged, which preserves milliseconds and avoids the ambiguous hour at a daylight-saving change. |
| F7 | The Embed reports a service-worker registration failure only inside its own shadow DOM. No event is emitted, so Requirement 2.4 cannot be met by listening to the element. | `ArchiverView` registers the worker itself first (`registerRecordingWorker`) and shows the error if that fails. The Embed's later registration uses the same URL and scope, so it is a no-op. |
| F8 | Requirement 2.7 says zero network requests for `ui.js` before the user opens the Archiver_View. `App.svelte` already requests `/replay/ui.js` (the replay viewer script) on every page. | Resolved: Requirement 2.7 is read as the recorder script `/recorder/awp-ui.js`. The existing `/replay/ui.js` request is unchanged. |
| F9 | Requirement 6.6 (a Page_WACZ over the limit is reported and not uploaded) and 7.10 (the form shows an error on `archiveFile` when the file is over the limit) overlap. | Resolved: 6.6 applies at download time and aborts the download as soon as the limit is exceeded, so no `File` exists. 7.10 applies when the user replaces the file with one that is too large. |
| F10 | Requirements 8.4 and 8.5 (step-named errors, 60 s timeout) and 8.7 (the `/upload` route behaves exactly as before) conflict if both are read literally. | Resolved: Requirement 8.7 keeps `/upload` as before except for the date handling (criteria 8 to 10) and the `http://` acceptance (criteria 12 and 13). Step naming and the timeout (8.4, 8.5) apply only when `prefill` is present. |
| F11 | `vite.config.ts` (asset plugin, `dom` test project) and `package.json` (`jsdom` devDependency) must change for Requirements 2.1 and 10.6. | Resolved: Requirement 8.11 now allows small changes to these two files, made only to serve the recorder assets, add the DOM test environment as a dev dependency, and add its test project. No other change to them is part of this feature. |
| F12 | `validateFormFields` does not check `sameAs` length. The lexicon allows 128 graphemes per item, and tracking-parameter URLs often exceed it. | Out of scope. Noted under "Risks and follow-ups". |
| F13 | The recorder package is licensed AGPL-3.0-or-later. Serving its bundle from the site carries source-offer obligations. | Out of scope for the design. Noted for the maintainer. |

## Architecture

### File layout

```
vite.config.ts                         (modified: recorder asset plugin, test projects; Requirement 8.11)
package.json                           (modified: jsdom devDependency; Requirement 8.11)
vite/recorderAssets.ts                 (new: build/dev plugin that serves the package files)
src/
  env.d.ts                             (new: typing for VITE_CORS_PROXY_PREFIX)
  app/
    App.svelte                         (modified: /archive route, button, auth guard)
    archive/
      ArchiverView.svelte              (new: Archiver_View)
      RecorderHost.svelte              (new: wraps <archive-web-page>)
  components/
    UploadForm.svelte                  (modified: optional prefill prop, date handling)
  lib/
    dateNormalizer.ts                  (new: Date_Normalizer and helpers)
    formValidation.ts                  (modified: parse check for the two date fields, case-insensitive .wacz extension check)
    validation.ts                      (modified: isValidSameAsUri accepts http://)
    archiveRecord.ts                   (not edited: resolveOriginalUrl follows isValidSameAsUri)
    archiving/
      types.ts                         (new)
      config.ts                        (new: Default_CORS_Proxy, resolved config)
      corsProxy.ts                     (new: resolveCorsProxy)
      startUrl.ts                      (new: validateStartUrl)
      recorderErrors.ts                (new: recorderErrorMessage)
      pageMapper.ts                    (new: Page_Mapper, parsePageList, file naming)
      queueReducer.ts                  (new: queue reducer and selectors)
      recordingScope.ts                (new: scope constants and overlap check)
      recorderLoader.ts                (new: script loader, worker registration)
      recorderApi.ts                   (new: Recording_Worker API over the iframe window)
      archiveLimits.ts                 (new: ARCHIVE_MAX_BYTES and timeouts)
      collId.ts                        (new: generateCollId)
```

Everything under `src/lib/archiving/` except `recorderLoader.ts` and `recorderApi.ts` touches no DOM, network, or worker. Those two take their environment (document, custom element registry, service worker container, frame window) as parameters.

### Component hierarchy

```mermaid
flowchart TD
  App[App.svelte] -->|path = /archive and session| AV[ArchiverView]
  App -->|path = /upload| UV[UploadView] --> UF1[UploadForm - no prefill]
  AV --> RH[RecorderHost - archive-web-page element]
  AV -->|per queue entry, keyed by page id| UF2[UploadForm - prefill]
  AV --> Pure[src/lib/archiving - pure functions]
  AV --> API[RecorderApi - iframe contentWindow.fetch]
  RH -.->|iframe| SW[(Recording_Worker at /recorder/replay/)]
  API -.-> SW
  UF1 --> US[uploadSession.ts]
  UF2 --> US
  UF1 --> DN[dateNormalizer.ts]
  UF2 --> DN
```

### Asset and scope layout

```mermaid
flowchart LR
  subgraph pkg[node_modules/@webrecorder/archivewebpage/dist/embed]
    A[ui.js]
    B[replay/sw.js]
  end
  subgraph out[Site root]
    C[/recorder/awp-ui.js/]
    D[/recorder/replay/sw.js/]
    E[/replay/ sw.js, ui.js - existing/]
    F[/view/replay/ sw.js - existing/]
  end
  A -->|byte copy| C
  B -->|byte copy| D
```

| Scope | Owner | Relationship to `/recorder/replay/` |
|---|---|---|
| `/replay/` | existing viewer | disjoint |
| `/view/replay/` | existing viewer | disjoint |
| `/recorder/replay/` | Recording_Worker | none of the others is a prefix of it, and it is not a prefix of them |

`ui.js` is deliberately placed outside the worker scope (`/recorder/awp-ui.js`). `record.html` also asks for `./ui.js` relative to the scope, which does not exist, and `Embed.onLoad` then injects `scriptSrc` into the iframe. This is the same arrangement the reference uses (`awp-ui.js` next to `replay/sw.js`). On Netlify the `/*` rewrite may answer that stray request with `index.html`, which logs a script syntax error in the iframe console and has no other effect. This is covered by the manual smoke test.

### Recorder asset plugin (`vite/recorderAssets.ts`)

A small Vite plugin, not a hand-copied file:

- Resolves the package directory with `createRequire(import.meta.url).resolve("@webrecorder/archivewebpage/package.json")`. The package has no `exports` map, so this works.
- `buildStart`: checks that `dist/embed/ui.js` and `dist/embed/replay/sw.js` exist. A missing file calls `this.error(...)` with a message that names the file and the package version, which fails the build (Requirement 2.2).
- `generateBundle`: `this.emitFile({ type: "asset", fileName: "recorder/awp-ui.js", source })` and the same for `recorder/replay/sw.js`, where `source` is the `Uint8Array` read from disk. No transform runs on emitted assets, so the output is byte-identical (Requirement 2.1).
- `configureServer`: registers a middleware directly (so it runs before Vite's SPA fallback) that answers `/recorder/awp-ui.js` and `/recorder/replay/sw.js` (ignoring the query string) with the file bytes and `Content-Type: text/javascript`. A missing file gives a 500 with the same message.
- Exports `RECORDER_ASSETS`, a list of `{ source, fileName }`, so a unit test can compare emitted bytes with the package files.

### Runtime flow

```mermaid
sequenceDiagram
  actor U as User
  participant AV as ArchiverView
  participant L as recorderLoader
  participant RH as RecorderHost (element)
  participant W as Recording_Worker (iframe window)
  participant UF as UploadForm
  participant PDS as PDS (uploadSession.ts)

  U->>AV: open /archive
  AV->>L: ensureRecorderLoaded() and registerRecordingWorker()
  L-->>AV: ready (or error shown)
  U->>AV: submit start URL
  AV->>RH: create element (coll, url, proxyPrefix, replaybase)
  RH-->>AV: rwp-page-loading (loading=false)
  AV->>W: GET ./w/api/c/coll?all=1
  W-->>AV: pages (count and URL list updated)
  U->>RH: press Finish in the recorder
  RH-->>AV: awp-finish
  AV->>W: GET ./w/api/c/coll?all=1
  W-->>AV: pages, queue built (ids only)
  loop each queue entry, in order
    AV->>W: GET ./w/api/c/coll/dl?format=wacz&pages=id
    W-->>AV: Page_WACZ stream, capped at 50 MiB
    AV->>UF: prefill {values, onUploaded, onSkip}
    U->>UF: edit and submit
    UF->>PDS: uploadBlob, resolveStrongRef (if any), createArchiveSession
    PDS-->>UF: AT-URI
    UF-->>AV: onUploaded(uri) or onSkip()
  end
  AV-->>U: summary (uploaded, skipped, AT-URIs)
```

### Archiver_View phases

```mermaid
stateDiagram-v2
  [*] --> preparing
  preparing --> start: recorder script loaded and worker registered
  preparing --> failed: load or registration error
  start --> recording: valid start URL
  recording --> recording: valid start URL and discard confirmed
  recording --> finishing: awp-finish
  finishing --> listError: list request failed
  listError --> finishing: retry
  listError --> start: start a new archive
  finishing --> empty: no page with an id
  empty --> start: start a new archive
  finishing --> queue: at least one entry
  queue --> summary: no pending entry
  summary --> start: start a new archive
```

Within `queue`, the current entry has its own download state: `downloading`, `ready`, `failed` (retry or skip), or `too-large` (skip only). That state lives in the component, not in the queue reducer, because the reducer is limited to three entry states (Requirement 9.8).

## Components and Interfaces

### `src/lib/archiving/types.ts`

```ts
export interface ArchivedPage {
  id: string;                    // non-empty
  url: string;                   // '' if the worker returned none
  title?: string;
  ts?: number | string;          // epoch ms from the list API, ISO string tolerated
}

export interface Prefill {
  title: string;
  sameAs: string[];              // exactly one item
  archiveDateCreatedAt: string;  // RFC 3339 UTC, e.g. 2024-05-01T12:30:45.123Z
  archiveFile: File;
}

export type EntryStatus = "pending" | "uploaded" | "skipped";
export interface QueueEntry { page: ArchivedPage; status: EntryStatus; recordUri: string | null; }
export interface QueueState { entries: QueueEntry[]; currentIndex: number | null; }
```

### `corsProxy.ts` and `config.ts`

```ts
// config.ts - the only place the default URL appears in src/ (Requirement 3.7)
export const DEFAULT_CORS_PROXY = "https://cors-proxy.webrecorder.net/proxy/";
export const corsProxyConfig = resolveCorsProxy(import.meta.env.VITE_CORS_PROXY_PREFIX);

// corsProxy.ts
export type ProxyConfig = { ok: true; prefix: string } | { ok: false; error: string };
export function resolveCorsProxy(raw: string | undefined | null, fallback?: string): ProxyConfig;
```

`resolveCorsProxy` treats `undefined`, `null`, `""` and whitespace-only as unset and returns the default. Any other value is valid only if `new URL(raw)` parses, `raw.startsWith("https://")` and `raw.endsWith("/")`. A valid value is returned unmodified. An invalid value returns `{ ok: false, error }` whose text names `VITE_CORS_PROXY_PREFIX` and says it must be an `https://` URL ending in `/`. There is no fallback to the default for an invalid value (Requirement 3.6). The `fallback` parameter exists so `corsProxy.ts` does not import `config.ts` and the default stays in one file.

`src/env.d.ts` declares `interface ImportMetaEnv { readonly VITE_CORS_PROXY_PREFIX?: string }`.

### `startUrl.ts`

```ts
export type StartUrlError = "empty" | "too-long" | "invalid" | "scheme";
export type StartUrlResult = { ok: true; url: string } | { ok: false; reason: StartUrlError };
export const START_URL_MAX_LENGTH = 2048;
export function validateStartUrl(input: string): StartUrlResult;
export function startUrlErrorMessage(reason: StartUrlError): string;
```

The input is trimmed first. Checks run in this order: empty, longer than 2048 UTF-16 code units, `new URL()` throws, protocol not `http:` or `https:`. On success `url` is the trimmed input. The component keeps the untrimmed text in the field on failure (Requirement 4.3).

### `recorderErrors.ts`

```ts
export type RecorderErrorType = "live-proxy-url-error" | "rate-limited" | "post-request-failed";
export function recorderErrorMessage(type: RecorderErrorType, status?: unknown): string;
```

Mapping, first match wins:

| Input | Message topic |
|---|---|
| `post-request-failed` | logging in to a site or using social media is not supported |
| `rate-limited` | the site is rate limiting requests |
| `live-proxy-url-error`, status 403 | the site blocked the request |
| `live-proxy-url-error`, status 429 | the site is rate limiting requests |
| `live-proxy-url-error`, integer status 501 to 599 | the site may be down or the URL invalid |
| anything else, including status 500, a missing status, a string, `NaN` | the page could not be loaded |

The function is total over `(type, unknown)` and has no side effects.

### `pageMapper.ts`

```ts
export function parsePageList(json: unknown): ArchivedPage[];
export function mapPageToPrefill(page: ArchivedPage, file: File, createdAt: Date): Prefill;
export function pageTitle(page: ArchivedPage): string;
export function sameAsFor(url: string): string;
export function archiveDateFor(ts: unknown, fallback: Date): string;
export function waczFileName(page: ArchivedPage, archiveDateIso: string): string;
export function truncateGraphemes(text: string, maxGraphemes: number, maxBytes: number): string;
```

- `parsePageList` reads `json.pages` (an array), keeps entries that are objects with a non-empty string `id`, preserves order, and coerces `url` to `""` and `title` to `undefined` when they are not strings. Entries without a usable `id` are dropped (Requirement 6.2). Any other input shape returns `[]`.
- `pageTitle`: the title truncated to 500 graphemes and 5000 UTF-8 bytes. If the result is empty or whitespace-only, the URL truncated the same way. The title is not otherwise altered. `UploadForm` already trims on submit.
- `sameAsFor`: removes one trailing `/` if present.
- `archiveDateFor`: a finite number, or a string that `Date.parse` accepts, giving an instant from 0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z (UTC, the Archive_Date_Range) becomes `new Date(ms).toISOString()`. Anything else, including an instant outside that range, becomes the fallback (the Page_WACZ creation time) as `toISOString()`. If the fallback itself is outside the range, it is clamped to the nearest bound (`0001-01-01T00:00:00.000Z` or `9998-12-31T23:59:59.999Z`) first, so the result is always inside the range.
  - Why the range is narrower than years 0000 to 9999: `toDatetimeLocal` returns `null` when the local year of the instant is outside 0000 to 9999. An instant in year 0000 or 9999 can have a local year of -1 or 10000 in a zone with a UTC offset (UTC-14 to UTC+14), which would leave the `datetime-local` field empty. Keeping every result at least one day inside both bounds (the largest offset is 14 hours) makes the local year stay within 0000 to 9999 in every time zone.
- `waczFileName`: `<host>-<YYYYMMDDTHHmmssZ>.wacz`, where `<host>` is the lower-cased page host with every character outside `[a-z0-9.-]` replaced by `-`, runs collapsed, cut to 100 characters, and `page` when empty or unparseable. The host part is unchanged by the file-name decision (it stays lower-cased as implemented); only the set of allowed characters in a generated name now includes upper-case letters, so the `T` and `Z` of the timestamp are valid. The result is at most 255 characters, matches `/^[A-Za-z0-9][A-Za-z0-9.-]*\.wacz$/`, and contains no path separator.
- `mapPageToPrefill` returns `{ title, sameAs: [sameAsFor(url)], archiveDateCreatedAt, archiveFile }`.

### `queueReducer.ts`

```ts
export type QueueAction =
  | { type: "load"; pages: ArchivedPage[] }
  | { type: "markUploaded"; recordUri: string }
  | { type: "skip" }
  | { type: "selectNext" };

export function initialQueue(): QueueState;
export function queueReducer(state: QueueState, action: QueueAction): QueueState;
export function nextPendingIndex(entries: QueueEntry[], from: number | null): number | null;
export function progressLabel(state: QueueState): string | null;   // "2 of 5"
export function summarize(state: QueueState): { uploaded: number; skipped: number; pending: number; total: number; recordUris: string[] };
```

- `load` replaces the state with one `pending` entry per page that has a non-empty id, in input order, with `currentIndex` set to the first entry (or `null` if there are none).
- `markUploaded` and `skip` act on the current entry only. They set its status, then set `currentIndex = nextPendingIndex(entries, currentIndex)`. With no current entry they return the state unchanged.
- `nextPendingIndex(entries, from)` searches indices `from + 1 .. end`, then `0 .. from`, and returns the first `pending` index, or `null` if none (Requirement 9.2 and 9.3). For `from = null` it searches from index 0.
- `selectNext` sets `currentIndex` the same way without changing any status.
- The reducer never reorders, adds, or removes entries after `load`, and never changes an `uploaded` or `skipped` entry.
- `progressLabel` returns `"<currentIndex + 1> of <total>"` or `null` when there is no current entry.

### `dateNormalizer.ts`

```ts
export interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; second: number; millisecond: number; }
export interface LocalZone {
  toEpochMs(parts: LocalParts): number;      // local wall time to instant
  toParts(epochMs: number): LocalParts;      // instant to local wall time
}
export const systemZone: LocalZone;                          // uses Date local getters and constructor
export function fixedOffsetZone(minutesEastOfUtc: number): LocalZone;   // for tests

export function normalizeDateTime(value: string, zone?: LocalZone): string | null;
export function isAtprotoDatetime(value: string): boolean;
export function toDatetimeLocal(iso: string, zone?: LocalZone): string | null;
export function resolveSubmitDate(value: string, prefillIso: string | null, zone?: LocalZone): string | null;
```

`normalizeDateTime` accepts exactly two shapes and returns `null` for everything else (it does not trim):

1. A `datetime-local` value: `YYYY-MM-DDTHH:mm`, `YYYY-MM-DDTHH:mm:ss`, or `YYYY-MM-DDTHH:mm:ss.f` with one to three fraction digits (padded on the right to milliseconds). It is interpreted in `zone` (default `systemZone`).
2. An RFC 3339 date-time that already has a zone: `YYYY-MM-DDTHH:mm:ss[.f+](Z|±hh:mm)`. Seconds are required, `T` and `Z` must be upper-case, the offset must have hours 00 to 23 and minutes 00 to 59, and `-00:00` is rejected. Fraction digits beyond three are truncated to milliseconds.

Both shapes are checked for calendar validity (month 1 to 12, day within the month including leap years, hour 0 to 23, minute and second 0 to 59). The result is `new Date(epoch).toISOString()`, for example `2024-01-01T15:00:00.000Z`. It is rejected (`null`) when the instant falls outside years 0000 to 9999, because `toISOString` would then emit an expanded year that is not a valid atproto datetime.

Local times that do not exist (daylight-saving gap) are resolved by the platform `Date` constructor, which moves them forward. Ambiguous local times (fall-back hour) resolve to the earlier instant. This follows the ECMAScript local-time rules, and tests that use a fixed-offset zone are not affected.

`isAtprotoDatetime` is the strict check used by tests: it matches `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$`, rejects `-00:00`, and checks calendar validity.

`toDatetimeLocal(iso, zone)` converts an instant to `YYYY-MM-DDTHH:mm:ss` in `zone` for display in the `datetime-local` input, or `null` if `iso` does not normalize or if the local year in `zone` is outside 0000 to 9999. `archiveDateFor` therefore stays inside the Archive_Date_Range (see its description in the Page_Mapper section).

`resolveSubmitDate(value, prefillIso, zone)` returns `prefillIso` unchanged when `prefillIso` is not null and `value === toDatetimeLocal(prefillIso, zone)` (the user did not edit the field). Otherwise it returns `normalizeDateTime(value, zone)`.

### `formValidation.ts` change

`validateFormFields` keeps every existing check and adds two:

```ts
if (fields.archiveDateCreatedAt.trim() && normalizeDateTime(fields.archiveDateCreatedAt.trim()) === null)
  errors.archiveDateCreatedAt = "Archive creation date must be a valid date and time.";
if (fields.uploadedAt.trim() && normalizeDateTime(fields.uploadedAt.trim()) === null)
  errors.uploadedAt = "Original upload date must be a valid date and time.";
```

The empty-string error for `archiveDateCreatedAt` stays as it is. Existing tests use `2024-01-01T00:00:00`, which normalizes, so they are unaffected.

`validateFormFields` also changes its archive-file extension fallback so that capital letters are accepted (Requirement 8.14). Today the check is `archiveFile.name.endsWith('.wacz')`. It becomes case-insensitive:

```ts
if (!ARCHIVE_MIME_TYPES.has(fields.archiveFile.type) && !fields.archiveFile.name.toLowerCase().endsWith('.wacz')) {
  errors.archiveFile = 'Archive file must be a WARC, WARC+GZIP, WACZ, or ZIP file.';
}
```

`.WACZ`, `.Wacz` and `Archive.Wacz` are accepted when the MIME type is not accepted. A name that does not end in `.wacz` in any letter case is still rejected in that situation. The size check, the accepted MIME types and the error message are unchanged, and no other character or file-name rule is added. This is what makes generated names with a capital `T` and `Z` consistent with the form's validation.

### `validation.ts` change and its effect on `archiveRecord.ts`

```ts
const SAME_AS_SCHEMES = ["at://", "https://", "http://"] as const;
export function isValidSameAsUri(uri: string): boolean {
  return SAME_AS_SCHEMES.some((scheme) => uri.startsWith(scheme) && uri.length > scheme.length);
}
```

The function returns true for a string that starts with `at://`, `https://` or `http://` and has at least one character after the scheme. It returns false for every other string, including the empty string, the bare schemes, upper-case schemes such as `HTTP://x`, and other schemes such as `ftp://x`. The check stays case-sensitive, as before.

Callers:

- `validateFormFields` calls it per `sameAs` entry and needs no edit. An `http://` entry no longer produces the `sameAs` error.
- `resolveOriginalUrl` in `archiveRecord.ts` returns the first entry for which `isValidSameAsUri` is true. It needs no edit, but its result changes: for `['http://a.com']` it now returns `'http://a.com'` instead of `null`, and `['http://a.com', 'https://b.com']` now returns `'http://a.com'`. `RecordViewer.svelte` therefore can show an `http://` original URL. The viewer treats the value as it treats `https://` entries (Requirement 8.13), and an `http://` URL is only a link target, not something the App fetches.

### `recordingScope.ts`

```ts
export const RECORDER_ASSET_BASE = "/recorder/";
export const RECORDER_SCRIPT_URL = "/recorder/awp-ui.js";
export const RECORDING_SCOPE = "/recorder/replay/";
export const RECORDING_SW_URL = "/recorder/replay/sw.js?serveIndex=1";
export const EXISTING_REPLAY_SCOPES = ["/replay/", "/view/replay/"] as const;
export function scopesOverlap(a: string, b: string): boolean;   // equal, or one is a prefix of the other
```

All scopes end in `/`, so a plain prefix test respects path-segment boundaries.

### `recorderLoader.ts`

```ts
export interface LoaderEnv {
  document: Document;
  registry: CustomElementRegistry;
  legacyWaitMs?: number;      // default 5000
}
export function ensureRecorderLoaded(env?: LoaderEnv): Promise<void>;
export function registerRecordingWorker(container?: ServiceWorkerContainer): Promise<void>;
```

`ensureRecorderLoaded`:

1. If `registry.get("archive-web-page")` exists, resolve without adding a script (Requirement 2.6).
2. If a load is already in flight or finished in this page session, return the same promise, so at most one `<script>` is ever added (Requirement 2.5).
3. Wait for `registry.whenDefined("replay-web-page")` or `legacyWaitMs`, whichever comes first. This lets the App's existing `/replay/ui.js` finish first, so the guard below only has to skip names, not race them.
4. Install a guard on the registry instance: an own `define` property that returns early when `registry.get(name)` is set and otherwise calls the original.
5. Append a classic `<script src="/recorder/awp-ui.js">` (not `type="module"`, because `Embed` reads `document.currentScript.src`).
6. On `load`: remove the guard (delete the own property), check that `archive-web-page` is defined, and resolve, otherwise reject. On `error`: remove the guard and the script, clear the in-flight promise so a later attempt can retry, and reject.

`registerRecordingWorker` rejects when `container` is undefined or `register(RECORDING_SW_URL, { scope: RECORDING_SCOPE })` rejects. It never touches the existing viewer's registrations (Requirement 2.4).

### `recorderApi.ts`

```ts
export type RecorderApiErrorKind = "no-frame" | "http" | "network" | "timeout" | "too-large";
export class RecorderApiError extends Error { kind: RecorderApiErrorKind; status?: number; }

export interface RecorderApi {
  listPages(coll: string): Promise<ArchivedPage[]>;                      // 30 s timeout
  downloadPageWacz(coll: string, page: ArchivedPage): Promise<Blob>;     // 120 s timeout, 50 MiB cap
  deleteCollection(coll: string): Promise<void>;                         // best effort
}
export type RecorderApiFactory = (getFrame: () => Window | null) => RecorderApi;
export const createFrameRecorderApi: RecorderApiFactory;
```

The default implementation calls `frame.fetch(url, { signal })` with a signal from the frame's own `AbortController` and a timer for the timeout. URLs are `./w/api/c/<coll>?all=1` and `./w/api/c/<coll>/dl?format=wacz&pages=<encodeURIComponent(id)>`, both relative to the iframe document. For downloads it reads `response.body` with a reader, adds up bytes, and as soon as the total exceeds `ARCHIVE_MAX_BYTES` it cancels the reader and throws `too-large`. On success it returns `new Blob(chunks, { type: "application/wacz" })`. `listPages` passes the JSON to `parsePageList`. A non-2xx status throws `http`, a rejected fetch throws `network`, an abort from the timer throws `timeout`, and a missing frame throws `no-frame`.

`ArchiverView` turns the returned Blob into a `File` named by `waczFileName`, with type `application/wacz`.

### `archiveLimits.ts`

```ts
export const ARCHIVE_MAX_BYTES = 52_428_800;   // equals lexicon archiveFile.maxSize and formValidation's limit
export const LIST_TIMEOUT_MS = 30_000;
export const DOWNLOAD_TIMEOUT_MS = 120_000;
export const SUBMIT_STEP_TIMEOUT_MS = 60_000;
export const START_URL_MAX_LENGTH = 2048;
```

A test reads `lexicons/at/archiving/session.json` and checks `ARCHIVE_MAX_BYTES` equals `archiveFile.maxSize`, and checks the boundary against `validateFormFields`. This avoids touching the private constant in `formValidation.ts`.

### `collId.ts`

```ts
export function generateCollId(randomBytes: () => Uint8Array, used: ReadonlySet<string>): string;
```

Encodes 16 random bytes as lower-case hex and draws again while the result is in `used`. `ArchiverView` passes `() => crypto.getRandomValues(new Uint8Array(16))` and adds each result to its own set of ids used in the current page session (Requirement 4.2). The draw loop stops with an error after 100 attempts, which only a broken random source can reach.

### `RecorderHost.svelte`

```ts
interface RecorderHostProps {
  coll: string;
  url: string;
  proxyPrefix: string;
  onPageLoaded: () => void;
  onFinish: () => void;
  onProxyError: (type: RecorderErrorType, status?: unknown) => void;
}
// exported: getFrameWindow(): Window | null
```

On mount it creates the element with `document.createElement("archive-web-page")` and sets properties (not attributes, so Lit's lower-cased attribute names cannot cause a mismatch) before appending: `proxyPrefix`, `coll`, `url`, `replaybase = RECORDING_SCOPE`, `sandbox = true`, `deepLink = false`. `deepLink` is off so the recorder does not write `#url=...` into the SPA's location. The component:

- listens on the element for `awp-finish`, `rwp-page-loading` (calls `onPageLoaded` when `detail.loading === false`), and `live-proxy-url-error` (reads `detail.status`);
- listens on `window` for `message` events of type `rate-limited` or `post-request-failed`, accepting a message only when `event.origin === location.origin` and `event.source` is the element's iframe `contentWindow` (the reference does neither check);
- implements `getFrameWindow()` as `el.renderRoot.querySelector("iframe")?.contentWindow ?? null`;
- removes every listener on destroy. The `Embed` registers its own `message` listener and never removes it, so the element is also removed from the DOM and dereferenced.

Tests use a fake component with the same props and a `getFrameWindow` that returns `null`, injected through the `Recorder` prop of `ArchiverView`.

### `ArchiverView.svelte`

```ts
interface Props {
  session: OAuthSession;
  navigate: (to: string) => void;
  // injection points, all with real defaults
  createApi?: RecorderApiFactory;
  Recorder?: Component<RecorderHostProps>;
  proxy?: ProxyConfig;                         // default corsProxyConfig
  prepare?: () => Promise<void>;               // default: ensureRecorderLoaded + registerRecordingWorker
  now?: () => Date;                            // default: () => new Date()
}
```

State: `phase` (see the state diagram), `proxy`, the start URL text and its inline error, `coll`, `pages` (the count and URL list shown while recording), `recorderMessage`, `queue` (a `QueueState` driven only through `queueReducer`), `files` (page id to `File`, kept until the entry is uploaded or skipped), `download` (`idle | downloading | ready | failed | too-large` for the current entry), `uploadedUris`, and `pendingDiscard`.

Behaviour:

- **Mount.** If `proxy.ok` is false, show the configuration error and do not run `prepare`, create an element, or send any request (Requirement 3.5 and 3.6). Otherwise run `prepare()`. On rejection show "The recorder could not start" with the reason (Requirement 2.4).
- **Start.** `validateStartUrl`. On failure show `startUrlErrorMessage` next to the input, keep the text, and change nothing else. On success, if a collection exists set `pendingDiscard` and show the confirmation. On confirm, `api.deleteCollection(oldColl)` (errors ignored), then generate a new `coll`, and render `Recorder` inside `{#key coll}`. On cancel, clear `pendingDiscard` only. `coll` is generated from `crypto.getRandomValues` (16 bytes, base-36 or hex) and re-drawn if it was already used in this session (Requirement 4.2).
- **While recording.** On `onPageLoaded`, call `api.listPages(coll)` and replace the count and URL list, ignoring any response older than the latest request. On `onProxyError`, show `recorderErrorMessage(type, status)` next to the unchanged count and list (Requirement 5.8).
- **Finish.** On `onFinish`, call `api.listPages(coll)`. A failure goes to `listError` with Retry and "Start a new archive". An empty result goes to `empty`. Otherwise dispatch `load` and move to `queue`.
- **Queue.** When the current entry changes and its file is not cached, call `api.downloadPageWacz`. On success build the `File` with `waczFileName(page, archiveDateFor(page.ts, now()))`, store it, and render the form with `mapPageToPrefill`. On `too-large` show the size message and offer Skip only. On other errors show a download error with Retry and Skip, leaving other entries untouched. The form is rendered inside `{#key currentEntry.page.id}`, so values from the previous entry are discarded (Requirement 7.1).
- **Result handling.** `onUploaded(uri)` dispatches `markUploaded`, appends `uri` to `uploadedUris`, and shows it. `onSkip()` dispatches `skip`. Either drops the entry's cached `File`.
- **Summary.** When `currentIndex` is `null` after at least one entry, show `summarize(queue)`: counts, and one AT-URI per uploaded entry, plus "Start a new archive" (discards the queue and returns to `start`) and "Back to home".
- **Unsaved work guard.** A `$effect` adds a `beforeunload` handler (`preventDefault`, empty `returnValue`) while the recorder has at least one page or the queue has a pending entry, and removes it otherwise and on destroy (Requirement 4.7 and 4.8).
- **Cleanup.** On destroy, call `api.deleteCollection(coll)` before the element is removed (best effort).
- The "Home" button calls `navigate("/")` (Requirement 1.5).

### `UploadForm.svelte` changes

New optional prop:

```ts
interface UploadPrefill {
  values: Prefill;
  onUploaded: (uri: string) => void;
  onSkip: () => void;
}
interface Props { session: OAuthSession; navigate: (to: string) => void; prefill?: UploadPrefill; }
```

Changes, all inside `UploadForm.svelte` unless noted:

1. **Initial state.** When `prefill` is set, `title`, `sameAs`, and `archiveFile` start from `prefill.values`, and `archiveDateCreatedAt` starts from `toDatetimeLocal(values.archiveDateCreatedAt)`. All fields stay editable. Choosing a new file already clears `archiveBlobRef` (`onchange` sets it to `null`), which meets Requirement 7.9.
2. **Dates.** After validation, `archiveDateCreatedAt` and `uploadedAt` (when non-empty) are set with `resolveSubmitDate(value, prefill?.values.archiveDateCreatedAt ?? null)` for the first and `normalizeDateTime(value.trim())` for the second (Requirement 8.9). This applies with or without `prefill`.
3. **Error display for `uploadedAt`.** The "Original Upload Date" field gets the same `field-error` block the other fields have, so the new `errors.uploadedAt` is visible.
4. **Double-submit guard.** `handleSubmit` returns immediately if `submitting` is already true. The submit button was already disabled while submitting, so existing behaviour is unchanged.
5. **Prefill mode only.**
   - Each network step runs through `step(name, fn)`. In prefill mode `step` races `fn()` against a 60 s timer and rethrows failures as `Error("<name> failed: <message>")` with names "Uploading the archive file", "Uploading the cover image", "Resolving the Bluesky post", and "Creating the record". Without `prefill`, `step` returns `fn()` and the existing messages are unchanged (Requirement 8.7).
   - On success, `onUploaded(uri)` is called and the built-in success panel is not shown.
   - The "Back" and "Cancel" buttons are replaced by one "Skip this page" button that calls `onSkip()`.
   - The error path already keeps `archiveBlobRef`, `coverBlobRef`, and every field value, and re-enables the submit button in `finally`, so a retry does not re-upload the blob (Requirement 8.4).

### `App.svelte` changes

1. `const pathname = $derived(path.split("?")[0])`.
2. A button "Archive a website" in the signed-in home card that calls `navigate("/archive")`. It is the only control with that label.
3. A route branch placed before the `/view/` branch: `{:else if did && session && pathname === "/archive"}` renders `<ArchiverView {session} {navigate} />`.
4. `authResolved`, a new `$state(false)`, set to `true` at the end of `initSession` (in a `finally`) and in `onAuthSuccess`.
5. An `$effect` that runs when `authResolved && !did && pathname === "/archive"`, calls `history.replaceState({}, "", "/")` and sets `path = "/"` (Requirement 1.3). It covers direct URL entry, reload, and back/forward because `popstate` already updates `path`.
6. While `!authResolved && pathname === "/archive"`, the template shows the existing "Restoring session…" card so the Login page does not flash.

The existing `/upload`, `/view/<rkey>`, and callback branches are untouched. The existing `<svelte:head>` block that loads `/replay/ui.js` is also untouched.

### `vite.config.ts` changes

```ts
plugins: [svelte(), recorderAssets()],
test: {
  setupFiles: ["src/test/noNetwork.ts"],
  projects: [
    { extends: true, test: { name: "unit", environment: "node", exclude: ["**/*.dom.test.ts", "node_modules/**"] } },
    { extends: true, resolve: { conditions: ["browser"] },
      test: { name: "dom", environment: "jsdom", include: ["src/**/*.dom.test.ts"] } },
  ],
},
```

Component and loader tests are named `*.dom.test.ts` and run in `jsdom` with Svelte's `browser` export condition. All existing tests stay in the Node project and keep their current environment, so the `browser` condition cannot change how `@atproto/api` resolves for them. `jsdom` is added as a devDependency. Components are mounted with Svelte's own `mount` and `flushSync`, so no Testing Library package is needed. `src/test/noNetwork.ts` replaces `globalThis.fetch` with a function that throws and blocks `net.Socket.prototype.connect`, which makes any outbound request attempted by a test fail that test (Requirement 10.7). Tests that need `fetch` stub it themselves.

If the `projects` shape or the `browser` condition does not behave as described with Vitest 4.1.4, the fallback is a second config file used by a `test:dom` script. This is the first task in the implementation plan so the risk is checked before other work depends on it.

## Data Models

### Recorder inputs and outputs

| Name | Shape | Notes |
|---|---|---|
| Page list response | `{ pages: unknown[], size: number }` | Only `pages` is read. Entry fields used: `id`, `url`, `title`, `ts`. |
| `ArchivedPage.ts` | epoch ms number, or an ISO string if the worker ever returns one | Anything not parseable, or outside the Archive_Date_Range (0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z), falls back to the Page_WACZ creation time. |
| Page_WACZ | `Blob` then `File` | Type `application/wacz`, name from `waczFileName`, size at most 52,428,800 bytes. |
| `proxyPrefix` | `string` | Passed to the element unmodified. |

### Record produced by the form

Unchanged from `ArchiveSessionRecord` in `uploadSession.ts`. The only difference is the value format:

| Field | Before | After |
|---|---|---|
| `archiveDateCreatedAt` | raw `datetime-local` value, no zone | `YYYY-MM-DDTHH:mm:ss.SSSZ` (UTC) |
| `uploadedAt` | raw `datetime-local` value, no zone, or omitted | `YYYY-MM-DDTHH:mm:ss.SSSZ`, or omitted when empty |

### Mapping from page to Prefill

| `ArchivedPage` | `Prefill` |
|---|---|
| `title` (non-blank) | `title`, cut to 500 graphemes and 5000 bytes |
| `title` absent or blank | `title` = `url`, cut the same way |
| `url` | `sameAs[0]` = `url` without one trailing `/` |
| `ts` (valid, inside the Archive_Date_Range) | `archiveDateCreatedAt` = `new Date(ts).toISOString()` |
| `ts` absent, invalid or outside the range | `archiveDateCreatedAt` = Page_WACZ creation time as ISO UTC, clamped to the range |
| downloaded Blob | `archiveFile` = `File(blob, waczFileName(...), { type: "application/wacz" })` |

### Date formats

| Where | Format | Example |
|---|---|---|
| `datetime-local` input value | `YYYY-MM-DDTHH:mm[:ss[.fff]]`, local wall time | `2024-05-01T08:30:45` |
| `Prefill.archiveDateCreatedAt` and submitted record | UTC with `Z`, millisecond precision | `2024-05-01T12:30:45.000Z` |
| Accepted zone-bearing input | `YYYY-MM-DDTHH:mm:ss[.f+](Z\|±hh:mm)` | `2024-05-01T08:30:45-04:00` |

### Queue state example

```ts
{
  entries: [
    { page: { id: "a1", url: "https://example.com/" }, status: "uploaded", recordUri: "at://did:plc:x/at.archiving.session/3k..." },
    { page: { id: "b2", url: "https://example.com/about" }, status: "pending", recordUri: null },
    { page: { id: "c3", url: "https://example.com/blog" }, status: "pending", recordUri: null }
  ],
  currentIndex: 1        // progressLabel: "2 of 3"
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Notes that apply to every property below:

- Date properties use `fixedOffsetZone(minutes)` with generated offsets, so they do not depend on the machine's time zone or on daylight-saving rules.
- Page properties use pages whose URL is an `http` or an `https` URL (finding F1).
- Properties 1 to 7 use `src/lib/dateNormalizer.ts`. Properties 8 to 14 and 22 to 25 are pure functions with no environment. Properties 15 to 21 use `pageMapper.ts` and `validateFormFields`. Property 26 uses `isValidSameAsUri` and `resolveOriginalUrl`. Property 27 uses `validateFormFields`.

### Property 1: Normalized local dates are valid atproto datetimes

*For any* valid `datetime-local` value (any calendar-valid year 0000 to 9999 date, any time, with or without seconds and milliseconds) and any fixed-offset zone whose result stays within years 0000 to 9999, `normalizeDateTime` returns a string for which `isAtprotoDatetime` is true and which ends in `Z`.

**Validates: Requirements 8.8, 8.9, 10.10**

### Property 2: Normalization preserves the instant

*For any* valid `datetime-local` value and fixed-offset zone, `Date.parse(normalizeDateTime(value, zone))` equals `zone.toEpochMs` of the parsed parts. *For any* valid RFC 3339 value with `Z` or `±hh:mm` (not `-00:00`), `Date.parse(normalizeDateTime(value))` equals `Date.parse(value)` truncated to milliseconds.

**Validates: Requirements 8.8**

### Property 3: Normalization is idempotent

*For any* string `s` with `normalizeDateTime(s) !== null`, `normalizeDateTime(normalizeDateTime(s)) === normalizeDateTime(s)`.

**Validates: Requirements 8.8, 8.9**

### Property 4: Invalid date strings are rejected

*For any* string that is not one of the accepted shapes, or that has an impossible calendar date or time (month 13, day 31 in a 30-day month, hour 24, minute 60, second 60, February 29 in a non-leap year), or that uses a lower-case `t` or `z`, or the offset `-00:00`, or an instant outside years 0000 to 9999, `normalizeDateTime` returns `null`.

**Validates: Requirements 8.10**

### Property 5: Form validation agrees with the normalizer

*For any* non-blank string `s`, `validateFormFields` reports an `archiveDateCreatedAt` error when `normalizeDateTime(s.trim()) === null` and reports none when it is not null (all other fields valid). The same holds for `uploadedAt`, which also reports nothing when it is blank.

**Validates: Requirements 8.10, 10.9**

### Property 6: `toDatetimeLocal` inverts normalization

*For any* valid `datetime-local` value with seconds precision and any fixed-offset zone, `toDatetimeLocal(normalizeDateTime(value, zone), zone)` equals the value padded to `YYYY-MM-DDTHH:mm:ss`.

**Validates: Requirements 7.4, 7.7** (finding F6)

### Property 7: An unedited prefilled date is submitted unchanged

*For any* instant in years 0000 to 9999 and its ISO UTC string `iso` (millisecond precision), `resolveSubmitDate(toDatetimeLocal(iso, zone), iso, zone) === iso`. When the value differs from `toDatetimeLocal(iso, zone)`, the result equals `normalizeDateTime(value, zone)`.

**Validates: Requirements 7.4, 8.9**

### Property 8: Blank proxy configuration resolves to the default

*For any* value that is `undefined`, `null`, or a string made only of whitespace (including the empty string), `resolveCorsProxy(value)` returns `{ ok: true, prefix: DEFAULT_CORS_PROXY }`.

**Validates: Requirements 3.1, 3.2**

### Property 9: A valid proxy override is used unmodified

*For any* string that parses as a URL, starts with `https://`, and ends with `/`, `resolveCorsProxy` returns `{ ok: true, prefix }` with `prefix` strictly equal to the input.

**Validates: Requirements 3.3, 3.4**

### Property 10: An invalid proxy override is an error with no fallback

*For any* non-whitespace string that fails to parse as a URL, or does not start with `https://`, or does not end with `/`, `resolveCorsProxy` returns `{ ok: false }` whose `error` contains `VITE_CORS_PROXY_PREFIX`, and no field of the result equals `DEFAULT_CORS_PROXY`.

**Validates: Requirements 3.5, 3.6**

### Property 11: Start URL classification

*For any* string `s`, `validateStartUrl(s)` returns `ok: true` with `url === s.trim()` exactly when the trimmed string has 1 to 2048 characters, parses as a URL, and has the scheme `http` or `https`. Otherwise it returns `ok: false` with reason `empty` (trimmed length 0), `too-long` (over 2048), `invalid` (does not parse), or `scheme` (parses with another scheme), checked in that order.

**Validates: Requirements 4.1, 4.2, 4.3**

### Property 12: Collection ids are unique within a session

*For any* sequence of draws from `generateCollId` against a growing set of used ids, including a random source that repeats values, every returned id is non-empty and not already in the used set.

**Validates: Requirements 4.2**

### Property 13: Recorder error classification

*For any* status value: `recorderErrorMessage("live-proxy-url-error", 403)` is the "blocked" message, status 429 is the "rate limiting" message, any integer from 501 to 599 is the "down or invalid URL" message, and every other value (including 500, other integers, non-integers, strings, `NaN`, `undefined`) is the "could not be loaded" message. `rate-limited` always gives the "rate limiting" message and `post-request-failed` always gives the "log in or social media" message, whatever the status.

**Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6**

### Property 14: Recorder error mapping is total and deterministic

*For any* event type and any status of any type, `recorderErrorMessage` returns a non-empty string without throwing, and two calls with the same arguments return the same string.

**Validates: Requirements 5.7**

### Property 15: Page list parsing keeps exactly the pages that have an id, in order

*For any* array of raw entries in which some have a missing, non-string, or empty `id`, `parsePageList({ pages })` returns exactly the entries with a non-empty string `id`, in the original order, with `id` unchanged. Dispatching `load` with that result produces a queue whose entries have the same ids in the same order, all `pending`. Any input that is not an object with a `pages` array returns `[]`.

**Validates: Requirements 6.2, 6.7**

### Property 16: Generated WACZ file names are valid

*For any* page URL string (including unparseable ones, very long hosts, and non-ASCII hosts) and any valid date, `waczFileName` returns a string of 1 to 255 characters that ends in `.wacz`, matches `/^[A-Za-z0-9][A-Za-z0-9.-]*\.wacz$/`, and contains no `/` or `\`. The host part stays lower-cased; the regex allows capitals so that the `T` and `Z` of the timestamp match.

**Validates: Requirements 6.5**

### Property 17: Title selection and length limit

*For any* page title (any Unicode string, including empty, whitespace-only, and longer than 500 graphemes) and any URL: if the title truncated to 500 graphemes and 5000 UTF-8 bytes has non-whitespace content, the mapped `title` equals that truncated title. Otherwise it equals the URL truncated the same way. In both cases the grapheme count is at most 500, the UTF-8 length is at most 5000, and the `title` is not blank when the URL is not blank.

**Validates: Requirements 7.2**

### Property 18: `sameAs` is the URL without one trailing slash

*For any* page URL, the mapped `sameAs` has exactly one item, equal to the URL with a single trailing `/` removed if the URL ends with `/`. A URL ending in `//` loses only one slash.

**Validates: Requirements 7.3**

### Property 19: Archive date comes from `ts`, else from the creation time

*For any* finite number or parseable date string `ts` that denotes an instant from 0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z, `archiveDateFor(ts, fallback)` equals `new Date(ts).toISOString()` and satisfies `isAtprotoDatetime`. *For any* other value (undefined, `NaN`, infinities, numbers or strings denoting an instant outside that range, including years 0000 and 9999, unparseable strings, other types) and any `fallback` inside the range, the result equals `fallback.toISOString()`. *For any* `fallback` outside the range, the result is the nearest bound. *For any* `ts` and `fallback`, the result is inside the range, satisfies `isAtprotoDatetime`, and `toDatetimeLocal(result, zone)` is not `null` for every fixed-offset zone from UTC-14:00 to UTC+14:00. The generators draw `ts` and `fallback` from the range, from the two bounds and their neighbours (including the first and last millisecond of years 0000, 0001, 9998 and 9999), and from far outside it.

**Validates: Requirements 7.4, 7.5**

### Property 20: Prefill from a valid page passes form validation

*For any* page with a non-blank title of any length or a blank title, an `http` or `https` URL, and any `ts` (valid, invalid, or outside the Archive_Date_Range), any fallback date (including one outside the range, which is clamped), and any Page_WACZ `File` of type `application/wacz` whose size is at most 52,428,800 bytes, `validateFormFields` applied to the `Prefill` (with the other fields at their empty defaults) returns no errors, and `prefill.archiveFile` is the same `File` object that was passed in. The same holds when `archiveDateCreatedAt` is replaced by `toDatetimeLocal(prefill.archiveDateCreatedAt, zone)`, which is never `null`, for the system zone and for every fixed-offset zone from UTC-14:00 to UTC+14:00.

**Validates: Requirements 7.6, 7.8, 8.13, 10.3**

### Property 21: Archive size limit boundary

*For any* non-negative integer size, a file of type `application/wacz` with that size produces no `archiveFile` error from `validateFormFields` when the size is at most 52,428,800 bytes, and produces an `archiveFile` error when it is larger. The values 52,428,800 and 52,428,801 are always among the cases tested.

**Validates: Requirements 7.10, 6.5, 6.6**

### Property 22: Progress label

*For any* queue state with a non-null `currentIndex`, `progressLabel` equals `"<currentIndex + 1> of <entries.length>"` and the position is between 1 and the total inclusive. When `currentIndex` is `null` the label is `null`.

**Validates: Requirements 9.1**

### Property 23: The next current entry is the next pending one, with wrap-around

*For any* queue state and any `markUploaded` or `skip` applied to its current entry, the new `currentIndex` equals `nextPendingIndex` of the updated entries starting after the old index: the first pending entry after the old index, otherwise the earliest pending entry, otherwise `null`. The new current entry, when there is one, is always `pending`. `selectNext` follows the same rule and changes no status.

**Validates: Requirements 9.2, 9.3**

### Property 24: Summary is consistent with the queue

*For any* sequence of `markUploaded` and `skip` actions applied until no entry is pending, `summarize` reports `uploaded + skipped === total`, `pending === 0`, and `recordUris` has exactly `uploaded` items, equal to the URIs passed to `markUploaded` in the order the entries were completed.

**Validates: Requirements 9.4**

### Property 25: Queue invariant holds after every action

*For any* loaded queue and any sequence of `markUploaded`, `skip`, and `selectNext` actions, after every action each entry has exactly one status from `pending`, `uploaded`, `skipped`, the counts of the three statuses sum to the number of loaded entries, the entries keep their order and their pages, and an entry that is `uploaded` or `skipped` never changes again.

**Validates: Requirements 9.7, 9.8, 10.4**

### Property 26: `sameAs` scheme acceptance, and the original URL follows it

*For any* string `s`, `isValidSameAsUri(s)` is true exactly when `s` starts with `at://`, `https://` or `http://` and is longer than that scheme. *For any* array of strings, `resolveOriginalUrl` returns the first element for which `isValidSameAsUri` is true, or `null` when there is none, so an `http://` element is returned on the same basis as an `https://` element.

**Validates: Requirements 8.12, 8.13, 10.11**

### Property 27: The `.wacz` extension is accepted in any letter case

*For any* file name made of a base string and the extension `.wacz` in any combination of upper-case and lower-case letters, and any MIME type that is not in the accepted set, `validateFormFields` produces no `archiveFile` type error when the size is within the limit. *For any* file name that does not end in `.wacz` in any letter case, with a MIME type that is not in the accepted set, it produces the `archiveFile` type error. Examples that are always included: `a.wacz`, `a.WACZ`, `Archive.Wacz`, `archive.zip`, `archive.wacz.txt`.

**Validates: Requirements 8.14, 10.12**

## Error Handling

| Situation | Detection | User-visible result | State afterwards |
|---|---|---|---|
| `VITE_CORS_PROXY_PREFIX` invalid | `resolveCorsProxy` returns `ok: false` | Configuration error naming the variable and the required form. No recorder, no request. | Other routes work. No fallback to the default. |
| Recorder script fails to load | `ensureRecorderLoaded` rejects (`error` event, or element still undefined after `load`) | "The recorder could not start" with the reason. | Loader clears its in-flight promise, so reopening the view retries. |
| Worker registration fails or is unavailable (private mode, insecure context) | `registerRecordingWorker` rejects | Same "could not start" message. | Existing viewer registrations untouched. |
| Invalid start URL | `validateStartUrl` | Inline message next to the input. | Text kept, no recorder created, existing collection unchanged. |
| Proxy returns 403, 429, 5xx, other; POST failed | element event or `window` message | Message from `recorderErrorMessage` shown beside the list. | Count and list unchanged. |
| Message from another origin or another frame | origin and source check in `RecorderHost` | Ignored. | None. |
| Page list request fails or times out (30 s) | `RecorderApiError` (`http`, `network`, `timeout`, `no-frame`) | "The list of archived pages could not be loaded", with Retry and "Start a new archive". | No queue. |
| No page with an id | empty result from `parsePageList` | "Nothing was archived", with "Start a new archive". | No queue. |
| Page_WACZ download fails or times out (120 s) | `RecorderApiError` | Error for that page with Retry and Skip. | Other entries unchanged. |
| Page_WACZ larger than 50 MiB | `RecorderApiError("too-large")` thrown as soon as the byte count passes the limit | "This page exceeds the 50 MB archive limit", with Skip only. | Entry stays pending until skipped. No upload. |
| Unparseable date in a form | `validateFormFields` | Field error on `archiveDateCreatedAt` or `uploadedAt`. | No upload starts. |
| `uploadBlob`, `resolveStrongRef`, or `createArchiveSession` fails (prefill mode) | rejection, or the 60 s timer | "`<step>` failed: `<message>`". | Entry stays current, form values, blob refs and the downloaded file kept, submit enabled again. |
| Same failures without `prefill` | unchanged | Unchanged messages. | Unchanged. |
| Collection cleanup fails | `deleteCollection` rejects | None. | Ignored. The collection stays in IndexedDB until cleared by the browser. |
| Signed-out user opens `/archive` | `App.svelte` guard | Home page. | `history.replaceState` to `/`. |

Security-related handling:

- Start URLs are limited to `http` and `https`, so schemes such as `javascript:` and `data:` never reach the recorder.
- The proxy prefix must be `https://`. It is read at build time, never from the page URL or user input.
- `window` messages are accepted only from the recorder iframe, only from the App's own origin, and only for the three known types. The element's iframe is sandboxed through the `sandbox` property.
- No credentials are passed to the recorder or the proxy. The proxy still sees every URL the user records. This is noted under "Risks and follow-ups".

## Testing Strategy

### Approach

Property-based tests cover the pure functions. Example-based tests cover wiring, timing, and failure paths. Browser-only behaviour (service worker interception, the real recorder) is covered by a manual smoke test, because jsdom has no service worker.

Property-based tests use `fast-check` (already a devDependency), run at least 100 iterations (`numRuns: 100` or more), and carry a comment in this form:

```
// Feature: in-app-web-archiving, Property 25: Queue invariant holds after every action
```

Each property above is implemented by exactly one property test. Each test imports the pure function directly and uses no DOM.

### Test layout

| File | Environment | Contents |
|---|---|---|
| `src/lib/dateNormalizer.test.ts` | node | Properties 1 to 7, plus examples: non-UTC fixed zone gives `Z`, `+05:30` and `Z` inputs keep the instant, `-00:00` rejected, leap day, year 0000 and 9999 boundaries, DST-gap input resolved by the system zone, and agreement of `systemZone` with `new Date(y, m-1, d, h, mi)`. |
| `src/lib/formValidation.dates.test.ts` (new file; no `formValidation.test.ts` exists) | node | Property 5, Property 21, and the oversize-file example. |
| `src/components/UploadForm.test.ts` (existing file, which already tests `validateFormFields` and has a `makeArchiveFile` helper; new cases added) | node | Property 27 and the extension examples: `.wacz`, `.WACZ`, `.Wacz` and `Archive.Wacz` with an unaccepted MIME type are accepted; `archive.zip`, `archive.wacz.txt` and `archive` with an unaccepted MIME type are rejected. The existing tests in the file stay unchanged and keep passing. |
| `src/lib/archiving/corsProxy.test.ts` | node | Properties 8 to 10, plus the Requirement 10.1 examples: unset, empty, whitespace, valid override, `http://`, no trailing slash, not parseable. |
| `src/lib/archiving/startUrl.test.ts` | node | Property 11, boundaries at 2048 and 2049, `javascript:` and `ftp:` examples. |
| `src/lib/archiving/collId.test.ts` | node | Property 12. |
| `src/lib/archiving/recorderErrors.test.ts` | node | Properties 13 and 14, boundaries 500, 501, 599, 600. |
| `src/lib/archiving/pageMapper.test.ts` | node | Properties 15 to 20, an `http` page example whose Prefill passes `validateFormFields` (F1), and a 10,000-grapheme title example. |
| `src/lib/validation.test.ts` (existing file, edited) | node | The example "returns false for an http:// URI" becomes "returns true for an http:// URI" (`http://example.com`). New examples: `https://example.com` and `at://did:plc:abc/col/rkey` return true; `http://`, `https://`, `at://` and `""` return false. The Property 5 test (lines 151 to 170) uses the scheme set `at://`, `https://`, `http://` for both the accept and the reject generators. Property 26 (`isValidSameAsUri` part) is implemented here. |
| `src/lib/archiveRecord.test.ts` (existing file, edited) | node | Lines 94 to 97 and 104 to 106 no longer treat `http://bad.com` as invalid: the first becomes `['ftp://bad.com', 'https://good.com']` returning `https://good.com`, the second uses `['ftp://bad.com', 'ftp://worse.com']`. The test "rejects http:// entries" becomes "accepts http:// entries" and expects `http://example.com`. A new example shows `['http://a.com', 'https://b.com']` returns `http://a.com`. The existing Property 3 stays as it is and covers `resolveOriginalUrl` for Property 26. |
| `src/app/view/RecordViewer.test.ts` (existing file, edited) | node | Lines 181 to 185 use `ftp://invalid.com` as the skipped entry. The test "returns null when all entries are invalid (http://)" uses `ftp://a.com` and `ftp://b.com`. A new example shows an `http://` entry is returned. |
| `src/lib/archiving/queueReducer.test.ts` | node | Properties 22 to 25, plus examples: empty load, single entry, skip then upload. |
| `src/lib/archiving/archiveLimits.test.ts` | node | `ARCHIVE_MAX_BYTES` equals the lexicon `archiveFile.maxSize`; combined with Property 21. |
| `src/lib/archiving/recordingScope.test.ts` | node | For each existing replay scope, `scopesOverlap` with `RECORDING_SCOPE` is false in both directions. Sanity cases show `scopesOverlap` is true for equal and nested paths (Requirements 2.3 and 10.5). |
| `src/lib/archiving/recorderApi.test.ts` | node | Fake frame objects: request URLs and `encodeURIComponent` of ids, 200, 404, rejected fetch, timeout with fake timers, streamed body at 52,428,800 bytes (accepted) and 52,428,801 (throws `too-large` and cancels the reader), `no-frame`. |
| `vite/recorderAssets.test.ts` | node | `RECORDER_ASSETS` source files exist and have the same bytes as the emitted asset sources; a fake package directory with a missing file makes `buildStart` throw an error naming the file. |
| `src/lib/archiving/recorderLoader.dom.test.ts` | jsdom | Several `ensureRecorderLoaded` calls add one script; none is added when the element is already defined; the `define` guard skips duplicates and is removed afterwards, including after a load error; `registerRecordingWorker` with a fake container (success, rejection, undefined). |
| `src/components/UploadForm.dom.test.ts` | jsdom, `uploadSession` mocked | Date handling for `/upload` and prefill (record contains `Z` dates), unparseable date gives an error and no upload call, call order, step-named errors and the 60 s timeout in prefill mode only, retry without re-upload, double-submit guard, Skip button. |
| `src/app/archive/ArchiverView.dom.test.ts` | jsdom, fake Recorder, fake API | The Requirement 10.6 sequence (start, finish, prefilled form 1, upload 1, prefilled form 2, upload 2, summary); API failure for one page shows an error, makes no upload for it, and leaves other entries unchanged (Requirement 10.8); configuration error view; discard prompt (confirm and cancel); `beforeunload` add and remove; list failure, empty list, over-limit download. |
| `src/app/App.dom.test.ts` (new, the existing `App.test.ts` is not changed) | jsdom | One "Archive a website" control, navigation to `/archive` with `pushState`, signed-out redirect with `replaceState`. |

Components are mounted with `mount` and `flushSync` from `svelte`. The fake Recorder is a small Svelte component with the `RecorderHostProps` signature that exposes buttons or a handle for the test to trigger `onPageLoaded`, `onFinish`, and `onProxyError`. The fake API is a plain object implementing `RecorderApi` with queued responses.

### Property test generators

- Valid local date-times: year 0 to 9999, month 1 to 12, day 1 to the days of that month (leap years included), hour, minute, optional second, optional 1 to 3 fraction digits, rendered with zero padding.
- Fixed-offset zones: whole-minute offsets from -12:00 to +14:00.
- Invalid date strings: mutations of valid values (month 13, day 32, hour 24, minute 60, lower-case `t` or `z`, missing seconds in the zone-bearing shape, `-00:00`), plus arbitrary strings.
- Proxy values: `fc.webUrl({ validSchemes: ["https"] })` with and without a forced trailing slash, whitespace strings from `fc.stringOf(fc.constantFrom(" ", "\t", "\n"))`, and arbitrary strings filtered by the validity rule.
- Pages: `id` from `fc.string()` (including `""`), `url` from `fc.webUrl({ validSchemes: ["http", "https"] })` with optional trailing slash, `title` from `fc.string({ unit: "grapheme" })` up to 1500 graphemes mixed with blanks, `ts` from `fc.oneof` over integers in range, out-of-range numbers, `NaN`, and strings.
- Files: `Object.defineProperty(new File([], name, { type }), "size", { value })`, so sizes up to and above 50 MiB cost no memory.
- Queue actions: arrays of `markUploaded`, `skip`, `selectNext` over queues of 0 to 30 pages.

### Environment and rules for the whole suite

- `pnpm test --run` must exit with code 0 with no network and no service worker. `src/test/noNetwork.ts` is loaded for every project and makes `fetch` and socket connections throw. Any test that needs `fetch` stubs it itself.
- Component tests inject a fake `ServiceWorkerContainer` where needed. No test patches `navigator.serviceWorker` or `window.fetch` globally to reach the Recording_Worker API (Requirement 10.2).
- The existing `src/**/*.test.ts` files stay in the Node project and are not edited, except where the `http://` acceptance forces it (`validation.test.ts`, `archiveRecord.test.ts`, `RecordViewer.test.ts`, listed above). `UploadForm.test.ts` receives new cases only, with no change to existing ones. No existing test asserts the old raw-date behaviour, so the date change needs no edit to them (Requirement 8.11).

### Manual smoke test (before release)

This covers what jsdom cannot show, and it is run in `pnpm dev` and again with `pnpm build` followed by `pnpm preview`:

1. Sign in, open `/archive`, record two pages of a small `https` site, press Finish.
2. Confirm two forms appear in order with title, URL, and local date filled in, and that the date shown matches the capture time.
3. Upload the first page and skip the second. Confirm the summary shows 1 uploaded and 1 skipped and one AT-URI.
4. Open the uploaded record at `/view/<rkey>?did=...`. Confirm replay works, and that the DevTools Application panel shows three worker registrations with scopes `/replay/`, `/view/replay/`, and `/recorder/replay/` that do not interfere.
5. Reload `/archive` while signed out and confirm the redirect to `/`.
6. Open the downloaded Page_WACZ in replayweb.page to confirm it contains only the selected page.
7. Check the iframe console for the stray `ui.js` request noted under "Asset and scope layout" and confirm it is harmless.
8. Confirm `git diff -- reference` is empty.

## Risks and follow-ups

| Item | Detail | Suggested action |
|---|---|---|
| Recorder behaviour with `deepLink = false` | The reference sets `deepLink`. The design turns it off so the recorder does not rewrite the SPA hash. It has not been run. | Accepted by the user, with a defined fallback: check in the smoke test, and if the start URL is not honoured, set `deepLink` to true and accept the `#url=` hash. |
| Loader guard and legacy script order | The guard assumes the legacy `/replay/ui.js` has either finished or never will. If it finishes after the recorder bundle, its own `define` calls throw and stop it early. | The 5 s wait in step 3 makes this unlikely. If it shows up in practice, move the legacy script load behind the viewer route. |
| `http://` original URL in the viewer | `resolveOriginalUrl` can now return an `http://` URL, which `RecordViewer.svelte` shows as the original URL. Following such a link is an unencrypted request made by the user's browser. | Accepted by the user decision (F1). No code change beyond `isValidSameAsUri`. |
| `sameAs` length | Lexicon limit is 128 graphemes per item. `validateFormFields` does not check it, and long URLs are common. A PDS that validates the lexicon would reject the record. | Add the check as a separate change. |
| Third-party proxy | `cors-proxy.webrecorder.net` sees every URL and response the user records and has no availability guarantee. | Known and accepted in the requirements. A project-owned proxy only needs a new `VITE_CORS_PROXY_PREFIX` value. |
| Memory use | Each downloaded Page_WACZ is held in memory (up to 50 MiB) until the entry is finished. | Acceptable for one entry at a time. Entries are not pre-fetched. |
| Leftover collections | If the tab is closed, the collection stays in IndexedDB because the package's own cleanup call is outside the worker scope. | Best-effort delete on discard, new archive, and unmount. A sweep at mount could be added later. |
| Licence | `@webrecorder/archivewebpage` is AGPL-3.0-or-later and its bundle is served from the site. | Maintainer to confirm obligations (source offer, notices). The reference project ships `LICENSE.md` and `NOTICE`. |
| Test tooling | `jsdom` is a new devDependency, and the `projects` setup and `browser` condition have not been run with Vitest 4.1.4. The jsdom approach is accepted. | First implementation task: mount a trivial component under the `dom` project and run the full existing suite. |
