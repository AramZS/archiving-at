# Implementation Plan: In-App Web Archiving

## Overview

Implementation language: TypeScript (the design uses TypeScript throughout), with Svelte 5 components. The plan runs in this order:

1. Verify the DOM test environment first (jsdom under Vitest 4.1.4, existing suite still passing), because later component tests depend on it.
2. Fix the date handling and widen `isValidSameAsUri` to accept `http://`, with the existing tests that assert the old behaviour updated.
3. Build the pure `src/lib/archiving/*` modules, then the recorder loader, the recorder API and the Vite asset plugin.
4. Add the `prefill` prop to `UploadForm.svelte`, then `RecorderHost`, `ArchiverView` and the `/archive` route in `App.svelte`.

Each correctness property in the design is its own optional property-based test sub-task (fast-check, at least 100 runs, tagged with a `// Feature: in-app-web-archiving, Property N: ...` comment). Nothing under `reference/` is edited by any task.

## Tasks

- [x] 1. Verify the DOM test environment before anything depends on it
  - [x] 1.1 Add the jsdom test environment and the no-network guard
    - Add `jsdom` to `devDependencies` in `package.json` (dev dependency only; no Testing Library package)
    - In `vite.config.ts`, add `test.setupFiles: ["src/test/noNetwork.ts"]` and `test.projects` with a `unit` project (`environment: "node"`, excludes `**/*.dom.test.ts` and `node_modules/**`) and a `dom` project (`environment: "jsdom"`, `resolve.conditions: ["browser"]`, includes `src/**/*.dom.test.ts`), both with `extends: true`
    - Create `src/test/noNetwork.ts`: replace `globalThis.fetch` with a function that throws, and block `net.Socket.prototype.connect` when running in Node, so any outbound request attempted by a test fails that test
    - Change nothing else in `vite.config.ts` or `package.json`
    - _Requirements: 8.11, 10.7_

  - [x] 1.2 Verify jsdom mounting and that the existing suite still passes
    - Create a trivial fixture component `src/test/Fixture.svelte` and `src/test/mount.dom.test.ts` that mounts it with `mount` and `flushSync` from `svelte` under the `dom` project and asserts rendered text and a click handler update
    - Run `pnpm test --run` and confirm that the `dom` project passes under Vitest 4.1.4 and that every existing `src/**/*.test.ts` file still passes in the `unit` project with no edits to those files
    - Confirm the `browser` resolve condition applies only to the `dom` project, so `@atproto/api` resolution for the existing tests is unchanged
    - If the `projects` shape or the `browser` condition does not work with Vitest 4.1.4, apply the design's fallback: a second config file (for example `vitest.dom.config.ts`) used by a `test:dom` script in `package.json`, with the `unit` config keeping the existing suite; then re-run both and confirm they pass
    - _Requirements: 8.11, 10.6, 10.7_

- [x] 2. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Date normalization and date validation
  - [x] 3.1 Implement `src/lib/dateNormalizer.ts`
    - Export `LocalParts`, `LocalZone`, `systemZone`, `fixedOffsetZone`, `normalizeDateTime`, `isAtprotoDatetime`, `toDatetimeLocal`, `resolveSubmitDate`
    - `normalizeDateTime` accepts only the `datetime-local` shapes (`YYYY-MM-DDTHH:mm[:ss[.f{1,3}]]`, interpreted in the zone) and RFC 3339 with `Z` or `±hh:mm` (seconds required, upper-case `T` and `Z`, `-00:00` rejected, fraction truncated to milliseconds); checks calendar validity; rejects instants outside years 0000 to 9999; returns `toISOString()` output or `null`
    - `isAtprotoDatetime` is the strict check; `toDatetimeLocal` renders `YYYY-MM-DDTHH:mm:ss` in a zone; `resolveSubmitDate` returns the prefill ISO string unchanged when the field was not edited
    - Pure module: no DOM, network or worker access
    - _Requirements: 7.4, 8.8, 8.9, 10.1_

  - [x] 3.2 Add date parse checks to `src/lib/formValidation.ts`
    - Add the `archiveDateCreatedAt` and `uploadedAt` errors from the design: non-blank values that `normalizeDateTime` returns `null` for produce a field error; the existing empty-value error stays; blank `uploadedAt` still produces no error
    - Do not touch the private size constant
    - _Requirements: 8.10_

  - [x] 3.3 Write unit tests for the Date_Normalizer
    - Create `src/lib/dateNormalizer.test.ts`
    - Cover: a non-UTC fixed zone gives a `Z` result; `+05:30` and `Z` inputs keep the same instant; `-00:00`, lower-case `t`/`z` and a missing-seconds zoned value are rejected; leap day; year 0000 and 9999 boundaries and out-of-range results; `systemZone` agrees with `new Date(y, m-1, d, h, mi)`
    - _Requirements: 8.8, 10.1, 10.9_

  - [x] 3.4 Write property test for normalized local dates
    - **Property 1: Normalized local dates are valid atproto datetimes**
    - **Validates: Requirements 8.8, 8.9, 10.10**
    - Add to `src/lib/dateNormalizer.test.ts`; `numRuns` of at least 100; use `fixedOffsetZone` with generated offsets from -12:00 to +14:00

  - [ ]* 3.5 Write property test for instant preservation
    - **Property 2: Normalization preserves the instant**
    - **Validates: Requirements 8.8**
    - Add to `src/lib/dateNormalizer.test.ts`

  - [ ]* 3.6 Write property test for idempotence
    - **Property 3: Normalization is idempotent**
    - **Validates: Requirements 8.8, 8.9**
    - Add to `src/lib/dateNormalizer.test.ts`

  - [ ]* 3.7 Write property test for rejection of invalid date strings
    - **Property 4: Invalid date strings are rejected**
    - **Validates: Requirements 8.10**
    - Add to `src/lib/dateNormalizer.test.ts`; generate mutations of valid values (month 13, day 32, hour 24, minute 60, lower-case `t`/`z`, `-00:00`, February 29 in a non-leap year) plus arbitrary strings

  - [x] 3.8 Write property test for `toDatetimeLocal` inversion
    - **Property 6: `toDatetimeLocal` inverts normalization**
    - **Validates: Requirements 7.4, 7.7**
    - Add to `src/lib/dateNormalizer.test.ts`

  - [ ]* 3.9 Write property test for unedited prefilled dates
    - **Property 7: An unedited prefilled date is submitted unchanged**
    - **Validates: Requirements 7.4, 8.9**
    - Add to `src/lib/dateNormalizer.test.ts`

  - [ ]* 3.10 Write property test for validation agreeing with the normalizer
    - **Property 5: Form validation agrees with the normalizer**
    - **Validates: Requirements 8.10, 10.9**
    - Create `src/lib/formValidation.dates.test.ts` (a new file, so the existing `formValidation.test.ts` is not edited); also assert that an unparseable date produces an error for the field

  - [ ]* 3.11 Write property test for the archive size limit boundary
    - **Property 21: Archive size limit boundary**
    - **Validates: Requirements 7.10, 6.5, 6.6**
    - Add to `src/lib/formValidation.dates.test.ts`; build files with `Object.defineProperty(new File([], name, { type }), "size", { value })`; always include 52,428,800 and 52,428,801

  - [x] 3.12 Make the `.wacz` extension check case-insensitive in `src/lib/formValidation.ts`
    - Change `archiveFile.name.endsWith('.wacz')` to `archiveFile.name.toLowerCase().endsWith('.wacz')` in `validateFormFields`
    - Add no other character or file-name rule; leave the accepted MIME types, the size check and the error message unchanged
    - _Requirements: 8.11, 8.14_

  - [x] 3.13 Write unit tests for the case-insensitive `.wacz` extension check
    - **Property 27: The `.wacz` extension is accepted in any letter case**
    - **Validates: Requirements 8.14, 10.12**
    - Add to the existing `src/components/UploadForm.test.ts` (it already imports `validateFormFields` and has a `makeArchiveFile` helper; no `formValidation.test.ts` exists); add new cases only and leave existing tests unchanged
    - Examples with an unaccepted MIME type (for example `''` or `application/octet-stream`): `a.wacz`, `a.WACZ`, `a.Wacz` and `Archive.Wacz` give no `archiveFile` error; `archive.zip`, `archive.wacz.txt` and `archive` give the `archiveFile` type error
    - Add a fast-check property test (at least 100 runs, tagged `// Feature: in-app-web-archiving, Property 27: ...`) that applies a random upper/lower case mapping to `wacz` in the extension
    - Run the whole `UploadForm.test.ts` and confirm the existing tests still pass
    - _Requirements: 8.14, 10.12_

- [x] 4. Accept `http://` in `isValidSameAsUri`
  - [x] 4.1 Change `isValidSameAsUri` in `src/lib/validation.ts`
    - Accept strings that start with `at://`, `https://` or `http://` and have at least one character after the scheme; keep the check case-sensitive; reject everything else, including the empty string and bare schemes
    - Do not edit `archiveRecord.ts` or `validateFormFields`; both pick up the change through this function
    - _Requirements: 8.12, 8.13_

  - [x] 4.2 Update `src/lib/validation.test.ts` for the new behaviour
    - The example that asserts `http://` is rejected now asserts `http://example.com` returns true
    - Add examples: `https://example.com` and `at://did:plc:abc/col/rkey` return true; `http://`, `https://`, `at://` and `""` return false
    - Update the existing scheme property (lines 151 to 170) so its scheme set is `at://`, `https://`, `http://` for both the accept and reject generators
    - _Requirements: 8.11, 8.12, 10.11_

  - [x] 4.3 Update `src/lib/archiveRecord.test.ts`
    - Replace `http://bad.com` entries that were meant to be invalid with `ftp://` entries (lines 94 to 97 and 104 to 106)
    - Change "rejects http:// entries" to "accepts http:// entries" expecting `http://example.com`
    - Add an example: `['http://a.com', 'https://b.com']` returns `http://a.com`
    - Leave the existing Property 3 as it is
    - _Requirements: 8.11, 8.13_

  - [x] 4.4 Update `src/app/view/RecordViewer.test.ts`
    - Use `ftp://invalid.com` as the skipped entry (lines 181 to 185) and `ftp://a.com` and `ftp://b.com` in the all-invalid test (around lines 190 to 197)
    - Add an example showing an `http://` entry is returned as the original URL
    - _Requirements: 8.11, 8.13_

  - [x] 4.5 Write property test for `sameAs` scheme acceptance
    - **Property 26: `sameAs` scheme acceptance, and the original URL follows it**
    - **Validates: Requirements 8.12, 8.13, 10.11**
    - Add to `src/lib/validation.test.ts`, tagged with the Property 26 comment; also assert `resolveOriginalUrl` returns the first element for which `isValidSameAsUri` is true, or `null`

- [x] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Pure archiving modules in `src/lib/archiving/`
  - [x] 6.1 Create the shared types, limits and scope constants
    - `types.ts`: `ArchivedPage`, `Prefill`, `EntryStatus`, `QueueEntry`, `QueueState`
    - `archiveLimits.ts`: `ARCHIVE_MAX_BYTES` (52,428,800), `LIST_TIMEOUT_MS`, `DOWNLOAD_TIMEOUT_MS`, `SUBMIT_STEP_TIMEOUT_MS`, `START_URL_MAX_LENGTH`
    - `recordingScope.ts`: `RECORDER_ASSET_BASE`, `RECORDER_SCRIPT_URL`, `RECORDING_SCOPE`, `RECORDING_SW_URL`, `EXISTING_REPLAY_SCOPES`, `scopesOverlap`
    - `src/env.d.ts`: declare `ImportMetaEnv.VITE_CORS_PROXY_PREFIX?: string`
    - _Requirements: 2.3, 3.1, 4.1, 6.5, 6.6, 8.5_

  - [x] 6.2 Implement `corsProxy.ts` and `config.ts`
    - `resolveCorsProxy(raw, fallback?)`: unset, null, empty and whitespace-only give the fallback; a value that parses as a URL, starts with `https://` and ends with `/` is returned unmodified; anything else returns `{ ok: false, error }` naming `VITE_CORS_PROXY_PREFIX` and the required form, with no fallback
    - `config.ts` holds `DEFAULT_CORS_PROXY` (the only place the URL appears in `src/`) and `corsProxyConfig = resolveCorsProxy(import.meta.env.VITE_CORS_PROXY_PREFIX, DEFAULT_CORS_PROXY)`
    - `corsProxy.ts` must not import `config.ts`
    - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6, 3.7_

  - [x] 6.3 Implement `startUrl.ts`
    - `validateStartUrl` trims, then checks in order: empty, longer than 2048 code units, unparseable, scheme not `http`/`https`; returns the trimmed URL on success
    - `startUrlErrorMessage(reason)` returns the inline message text
    - _Requirements: 4.1, 4.2, 4.3_

  - [x] 6.4 Implement `collId.ts`
    - `generateCollId(randomBytes, used)`: 16 random bytes as lower-case hex, redrawn while in `used`, throws after 100 attempts
    - _Requirements: 4.2_

  - [x] 6.5 Implement `recorderErrors.ts`
    - `recorderErrorMessage(type, status?)` total and deterministic, with the mapping table from the design (403 blocked; 429 and `rate-limited` rate limiting; integer 501 to 599 down or invalid URL; `post-request-failed` login/social media; everything else could not be loaded)
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 5.7_

  - [x] 6.6 Implement `pageMapper.ts`
    - `parsePageList`, `mapPageToPrefill`, `pageTitle`, `sameAsFor`, `archiveDateFor`, `waczFileName`, `truncateGraphemes` as specified in the design (title cut to 500 graphemes and 5000 UTF-8 bytes, falling back to the URL; one trailing `/` removed; `ts` converted to ISO UTC when it lies from 0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z, else the fallback date clamped to that range, so `toDatetimeLocal` can render it in every time zone; file name `<host>-<YYYYMMDDTHHmmssZ>.wacz` with the host lower-cased as implemented; the name consists of `A-Za-z0-9`, `.` and `-` only (so the `T` and `Z` are valid), starts with a letter or digit, ends in `.wacz`, has no path separator and is at most 255 characters)
    - Use `Intl.Segmenter` for grapheme counting; do not rewrite the URL scheme
    - _Requirements: 6.2, 6.5, 7.2, 7.3, 7.4, 7.5, 7.6, 7.8, 10.1_

  - [x] 6.7 Implement `queueReducer.ts`
    - `initialQueue`, `queueReducer` (`load`, `markUploaded`, `skip`, `selectNext`), `nextPendingIndex` (search after the current index, wrap to the start, `null` when none), `progressLabel`, `summarize`
    - After `load` the reducer never reorders, adds or removes entries and never changes an `uploaded` or `skipped` entry
    - _Requirements: 6.2, 9.1, 9.2, 9.3, 9.4, 9.7, 9.8_

  - [ ]* 6.8 Write unit test for the recording scope
    - Create `src/lib/archiving/recordingScope.test.ts`
    - For each entry of `EXISTING_REPLAY_SCOPES`, assert `scopesOverlap(RECORDING_SCOPE, entry)` is false in both argument orders; add sanity cases where equal and nested paths overlap
    - _Requirements: 2.3, 10.5_

  - [x] 6.9 Write unit test for the archive limit constant
    - Create `src/lib/archiving/archiveLimits.test.ts`
    - Read `lexicons/at/archiving/session.json` and assert `ARCHIVE_MAX_BYTES` equals `archiveFile.maxSize`; check the 52,428,800 / 52,428,801 boundary against `validateFormFields`
    - _Requirements: 6.5, 6.6, 7.10_

  - [ ]* 6.10 Write unit tests for the proxy configuration check
    - Create `src/lib/archiving/corsProxy.test.ts`
    - Cover: unset, empty and whitespace values resolve to the default; a valid override resolves unmodified; `http://`, missing trailing slash and unparseable values give `ok: false` with no fallback
    - _Requirements: 3.2, 3.3, 3.5, 3.6, 10.1_

  - [ ]* 6.11 Write property test for blank proxy values
    - **Property 8: Blank proxy configuration resolves to the default**
    - **Validates: Requirements 3.1, 3.2**
    - Add to `src/lib/archiving/corsProxy.test.ts`

  - [ ]* 6.12 Write property test for valid proxy overrides
    - **Property 9: A valid proxy override is used unmodified**
    - **Validates: Requirements 3.3, 3.4**
    - Add to `src/lib/archiving/corsProxy.test.ts`

  - [ ]* 6.13 Write property test for invalid proxy overrides
    - **Property 10: An invalid proxy override is an error with no fallback**
    - **Validates: Requirements 3.5, 3.6**
    - Add to `src/lib/archiving/corsProxy.test.ts`

  - [x] 6.14 Write unit tests for start URL validation
    - Create `src/lib/archiving/startUrl.test.ts`
    - Cover: valid `http` and `https` URLs, empty, whitespace-only, boundaries at 2048 and 2049 characters, `javascript:` and `ftp:` schemes, an unparseable string
    - _Requirements: 4.1, 4.2, 4.3, 10.1_

  - [ ]* 6.15 Write property test for start URL classification
    - **Property 11: Start URL classification**
    - **Validates: Requirements 4.1, 4.2, 4.3**
    - Add to `src/lib/archiving/startUrl.test.ts`

  - [ ]* 6.16 Write property test for collection id uniqueness
    - **Property 12: Collection ids are unique within a session**
    - **Validates: Requirements 4.2**
    - Create `src/lib/archiving/collId.test.ts`; include a random source that repeats values and the 100-attempt failure example

  - [ ]* 6.17 Write unit tests for recorder error messages
    - Create `src/lib/archiving/recorderErrors.test.ts`
    - Cover boundaries 500, 501, 599, 600 and examples for 403, 429, `rate-limited`, `post-request-failed`, a missing status
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 10.1_

  - [ ]* 6.18 Write property test for recorder error classification
    - **Property 13: Recorder error classification**
    - **Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6**
    - Add to `src/lib/archiving/recorderErrors.test.ts`

  - [ ]* 6.19 Write property test for total and deterministic error mapping
    - **Property 14: Recorder error mapping is total and deterministic**
    - **Validates: Requirements 5.7**
    - Add to `src/lib/archiving/recorderErrors.test.ts`

  - [ ]* 6.20 Write unit tests for the Page_Mapper
    - Create `src/lib/archiving/pageMapper.test.ts`
    - Cover: an `http` page whose Prefill passes `validateFormFields`; a 10,000-grapheme title; blank title falls back to the URL; a trailing-slash URL; an invalid `ts` falls back to the creation time
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.8, 10.1_

  - [ ]* 6.21 Write property test for page list parsing
    - **Property 15: Page list parsing keeps exactly the pages that have an id, in order**
    - **Validates: Requirements 6.2, 6.7**
    - Add to `src/lib/archiving/pageMapper.test.ts`; also dispatch `load` through `queueReducer` and check ids, order and `pending` status

  - [x] 6.22 Write property test for WACZ file names
    - **Property 16: Generated WACZ file names are valid**
    - **Validates: Requirements 6.5**
    - Add to `src/lib/archiving/pageMapper.test.ts`; the property now asserts the name matches `/^[A-Za-z0-9][A-Za-z0-9.-]*\.wacz$/` (capital letters such as the timestamp `T` and `Z` are valid), has 1 to 255 characters and contains no `/` or `\`

  - [ ]* 6.23 Write property test for title selection and length
    - **Property 17: Title selection and length limit**
    - **Validates: Requirements 7.2**
    - Add to `src/lib/archiving/pageMapper.test.ts`

  - [ ]* 6.24 Write property test for `sameAs` mapping
    - **Property 18: `sameAs` is the URL without one trailing slash**
    - **Validates: Requirements 7.3**
    - Add to `src/lib/archiving/pageMapper.test.ts`

  - [ ]* 6.25 Write property test for the archive date
    - **Property 19: Archive date comes from `ts`, else from the creation time**
    - **Validates: Requirements 7.4, 7.5**
    - Add to `src/lib/archiving/pageMapper.test.ts`; generators cover the range 0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z, both bounds and their neighbours (first and last millisecond of years 0000, 0001, 9998 and 9999), and far-outside values for both `ts` and the fallback; check that out-of-range `ts` gives the fallback, an out-of-range fallback is clamped to the nearest bound, and `toDatetimeLocal(result, zone)` is not `null` for fixed-offset zones from UTC-14:00 to UTC+14:00

  - [x] 6.26 Write property test that a Prefill passes form validation
    - **Property 20: Prefill from a valid page passes form validation**
    - **Validates: Requirements 7.6, 7.8, 8.13, 10.3**
    - Add to `src/lib/archiving/pageMapper.test.ts`; generate both `http` and `https` pages, at least 100 runs; also check with `toDatetimeLocal(prefill.archiveDateCreatedAt)`; generate `ts` and the fallback date across and beyond the range 0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z (including years 0000 and 9999), and check the `toDatetimeLocal` result is not `null` in fixed-offset zones from UTC-14:00 to UTC+14:00

  - [ ]* 6.27 Write unit tests for the queue reducer
    - Create `src/lib/archiving/queueReducer.test.ts`
    - Cover: empty load, single entry, skip then upload, wrap-around to an earlier pending entry
    - _Requirements: 9.2, 9.3, 9.7, 10.1_

  - [ ]* 6.28 Write property test for the progress label
    - **Property 22: Progress label**
    - **Validates: Requirements 9.1**
    - Add to `src/lib/archiving/queueReducer.test.ts`

  - [ ]* 6.29 Write property test for next-entry selection
    - **Property 23: The next current entry is the next pending one, with wrap-around**
    - **Validates: Requirements 9.2, 9.3**
    - Add to `src/lib/archiving/queueReducer.test.ts`

  - [ ]* 6.30 Write property test for summary consistency
    - **Property 24: Summary is consistent with the queue**
    - **Validates: Requirements 9.4**
    - Add to `src/lib/archiving/queueReducer.test.ts`

  - [ ]* 6.31 Write property test for the queue invariant
    - **Property 25: Queue invariant holds after every action**
    - **Validates: Requirements 9.7, 9.8, 10.4**
    - Add to `src/lib/archiving/queueReducer.test.ts`; queues of 0 to 30 pages, at least 100 generated action sequences

- [x] 7. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Recorder loading, Recording_Worker API and asset serving
  - [x] 8.1 Implement `src/lib/archiving/recorderLoader.ts`
    - `ensureRecorderLoaded(env?)`: resolve at once when `archive-web-page` is defined; share one in-flight promise so at most one classic `<script src="/recorder/awp-ui.js">` is added; wait for `whenDefined("replay-web-page")` or `legacyWaitMs` (default 5000); install a temporary own `define` guard on the registry that skips already-defined names; on `load` remove the guard and check the element is defined; on `error` remove the guard and script, clear the in-flight promise and reject
    - `registerRecordingWorker(container?)`: reject when `container` is undefined or `register(RECORDING_SW_URL, { scope: RECORDING_SCOPE })` rejects; never touch other registrations
    - Take `document`, the registry and the container as parameters
    - _Requirements: 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_

  - [x] 8.2 Implement `src/lib/archiving/recorderApi.ts`
    - `RecorderApiError` with kinds `no-frame`, `http`, `network`, `timeout`, `too-large`
    - `createFrameRecorderApi(getFrame)` returns `listPages` (30 s timeout, result through `parsePageList`), `downloadPageWacz` (120 s timeout, streams the body, cancels the reader and throws `too-large` as soon as the total exceeds `ARCHIVE_MAX_BYTES`, returns a `Blob` of type `application/wacz`) and best-effort `deleteCollection`
    - All calls use the frame window's own `fetch` with relative URLs `./w/api/c/<coll>?all=1` and `./w/api/c/<coll>/dl?format=wacz&pages=<encodeURIComponent(id)>`
    - _Requirements: 6.1, 6.3, 6.4, 6.5, 6.6, 6.8, 10.2_

  - [x] 8.3 Create the recorder asset plugin and register it
    - Create `vite/recorderAssets.ts`: resolve the package directory with `createRequire(import.meta.url).resolve("@webrecorder/archivewebpage/package.json")`; `buildStart` fails the build with an error naming the missing file and package version when `dist/embed/ui.js` or `dist/embed/replay/sw.js` is absent; `generateBundle` emits `recorder/awp-ui.js` and `recorder/replay/sw.js` as byte-identical assets; `configureServer` adds a middleware (before the SPA fallback) that serves both paths with `Content-Type: text/javascript`; export `RECORDER_ASSETS`
    - Add `recorderAssets()` to `plugins` in `vite.config.ts` and make no other change there
    - Do not copy package files into the repository
    - _Requirements: 2.1, 2.2, 8.11_

  - [ ]* 8.4 Write DOM tests for the recorder loader
    - Create `src/lib/archiving/recorderLoader.dom.test.ts` (jsdom project)
    - Cover: several `ensureRecorderLoaded` calls add one script; no script is added when the element is already defined; the `define` guard skips duplicates and is removed afterwards, including after a load error; a failed load can be retried; `registerRecordingWorker` with a fake container (success, rejection, undefined container)
    - _Requirements: 2.4, 2.5, 2.6, 10.1_

  - [ ]* 8.5 Write unit tests for the Recording_Worker API
    - Create `src/lib/archiving/recorderApi.test.ts` using fake frame objects
    - Cover: request URLs and `encodeURIComponent` of ids; 200; 404; rejected fetch; timeout with fake timers; streamed body of 52,428,800 bytes (accepted) and 52,428,801 (throws `too-large` and cancels the reader); `no-frame`
    - _Requirements: 6.1, 6.3, 6.4, 6.5, 6.6, 6.8, 10.2_

  - [ ]* 8.6 Write unit tests for the recorder asset plugin
    - Create `vite/recorderAssets.test.ts`
    - Assert `RECORDER_ASSETS` source files exist and the emitted asset sources have the same bytes; assert a fake package directory with a missing file makes `buildStart` throw an error that names the file
    - _Requirements: 2.1, 2.2_

- [x] 9. Prefill support in the upload form
  - [x] 9.1 Update `src/components/UploadForm.svelte`
    - Add the optional `prefill?: { values: Prefill; onUploaded(uri); onSkip() }` prop; when set, start `title`, `sameAs` and `archiveFile` from `values` and `archiveDateCreatedAt` from `toDatetimeLocal(values.archiveDateCreatedAt)`; all fields stay editable; choosing a new file keeps clearing `archiveBlobRef`
    - After validation set `archiveDateCreatedAt` with `resolveSubmitDate(value, prefill?.values.archiveDateCreatedAt ?? null)` and a non-empty `uploadedAt` with `normalizeDateTime(value.trim())`, with or without `prefill`
    - Add the `field-error` block for `uploadedAt`
    - Return from `handleSubmit` when `submitting` is already true
    - In prefill mode only: wrap each network step in `step(name, fn)` that races a 60 s timer and rethrows as `<name> failed: <message>` (names: "Uploading the archive file", "Uploading the cover image", "Resolving the Bluesky post", "Creating the record"); call `onUploaded(uri)` on success instead of showing the built-in success panel; replace "Back" and "Cancel" with one "Skip this page" button calling `onSkip()`; keep blob refs and field values on failure so retry does not re-upload
    - Without `prefill` the `/upload` call sequence and messages stay as before
    - _Requirements: 7.1, 7.4, 7.7, 7.9, 7.10, 8.1, 8.2, 8.4, 8.5, 8.6, 8.7, 8.9, 8.10_

  - [ ]* 9.2 Write DOM tests for the upload form
    - Create `src/components/UploadForm.dom.test.ts` with `uploadSession` mocked
    - Cover: the record passed to `createArchiveSession` has RFC 3339 `Z` dates for `/upload` and for a Prefill, and `uploadedAt` only when set; an unparseable date shows a field error and makes no upload call; call order `uploadBlob`, `resolveStrongRef` (only when a post is given), `createArchiveSession`; step-named errors and the 60 s timeout (fake timers) in prefill mode only; retry without re-upload; double-submit guard; Skip button; an oversize file disables submit and keeps other values
    - _Requirements: 7.9, 7.10, 8.1, 8.4, 8.5, 8.6, 8.7, 8.9, 8.10, 10.9_

- [x] 10. Archiver view, recorder host and route
  - [x] 10.1 Create `src/app/archive/RecorderHost.svelte`
    - Props: `coll`, `url`, `proxyPrefix`, `onPageLoaded`, `onFinish`, `onProxyError`; export `getFrameWindow()`
    - Create `archive-web-page` with `document.createElement`, set properties (not attributes) before appending: `proxyPrefix`, `coll`, `url`, `replaybase = RECORDING_SCOPE`, `sandbox = true`, and `deepLink` from a single named constant `RECORDER_DEEP_LINK = false`, so the documented fallback (set it to `true`) is a one-line change
    - Listen on the element for `awp-finish`, `rwp-page-loading` (call `onPageLoaded` when `detail.loading === false`) and `live-proxy-url-error`; listen on `window` for `rate-limited` and `post-request-failed` messages, accepted only when `event.origin === location.origin` and `event.source` is the element's iframe `contentWindow`
    - On destroy remove all listeners and remove and dereference the element
    - _Requirements: 3.4, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 6.1_

  - [x] 10.2 Create `src/app/archive/ArchiverView.svelte`
    - Props: `session`, `navigate`, and injectable `createApi`, `Recorder`, `proxy`, `prepare`, `now`, each with the real default
    - Implement the phases and behaviour in the design: configuration error with no recorder and no request when `proxy.ok` is false; `prepare()` then start form with `validateStartUrl`, inline error and kept text; discard confirmation when a collection exists (confirm calls `deleteCollection` then creates a new `coll`, cancel changes nothing); `{#key coll}` around `Recorder`; list refresh on `onPageLoaded` ignoring stale responses; `recorderErrorMessage` beside the unchanged list; finish flow with `listError` (retry, start new), `empty`, and `queue`
    - Queue: drive state only through `queueReducer`; download each current entry once (retry and skip on failure, skip only on `too-large`); build the `File` with `waczFileName` and `archiveDateFor`; render `UploadForm` with `mapPageToPrefill` inside `{#key currentEntry.page.id}`; `onUploaded` shows the AT-URI and dispatches `markUploaded`; `onSkip` dispatches `skip`; display `progressLabel`; show `summarize` with "Start a new archive" and "Back to home"
    - Add the `beforeunload` guard via `$effect` while the recorder has pages or the queue has a pending entry, removed otherwise and on destroy; best-effort `deleteCollection` on destroy; the home control calls `navigate("/")`
    - _Requirements: 1.5, 2.4, 2.5, 3.4, 3.5, 3.6, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.8, 6.1, 6.2, 6.3, 6.4, 6.6, 6.7, 6.8, 7.1, 8.3, 8.4, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 10.2_

  - [x] 10.3 Update `src/app/App.svelte`
    - Add `pathname = $derived(path.split("?")[0])`; add the single "Archive a website" button in the signed-in home card calling `navigate("/archive")`
    - Add the `/archive` branch before the `/view/` branch rendering `<ArchiverView {session} {navigate} />` only when `did && session`
    - Add `authResolved` (`$state(false)`) set to true in a `finally` at the end of `initSession` and in `onAuthSuccess`; add an `$effect` that, when `authResolved && !did && pathname === "/archive"`, calls `history.replaceState({}, "", "/")` and sets `path = "/"`; show the existing "Restoring session…" card while `!authResolved && pathname === "/archive"`
    - Leave the `/upload`, `/view/<rkey>`, callback branches and the `/replay/ui.js` `<svelte:head>` block untouched
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6_

  - [ ]* 10.4 Write DOM tests for the Archiver_View
    - Create `src/app/archive/ArchiverView.dom.test.ts` with a fake Recorder component and a fake `RecorderApi` that returns at least 2 pages
    - Assert the event order: start, finish, prefilled form for page 1, upload of page 1, prefilled form for page 2, upload of page 2, summary
    - Cover: API failure for one page shows an error, makes no upload for it and leaves other entries unchanged; configuration error view with no recorder element and no request; invalid start URL keeps the text and shows an inline error; discard prompt (confirm and cancel); `beforeunload` handler added and removed; list failure with retry; empty list; over-limit download with skip only; the queue never uses a real service worker or network
    - _Requirements: 3.5, 3.6, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 6.4, 6.6, 6.7, 6.8, 9.4, 10.6, 10.8_

  - [ ]* 10.5 Write DOM tests for the App route and button
    - Create `src/app/App.dom.test.ts` (leave `src/app/App.test.ts` unchanged)
    - Cover: exactly one "Archive a website" control when signed in; activating it uses `history.pushState` without a reload; a signed-out user at `/archive` is sent to `/` with `history.replaceState` and no Archiver_View content renders; `/upload` and `/view/<rkey>` still render as before
    - _Requirements: 1.1, 1.2, 1.3, 1.6_

- [x] 11. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Confirm `git diff -- reference` is empty.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Tasks 4.2 to 4.4 are not optional because they update existing tests that would otherwise fail after the `http://` change.
- Each task references specific requirements for traceability. Property tests carry the property number and the requirement clauses they validate, and each design property is implemented by exactly one property test.
- Nothing under `reference/` is read-write for any task. `git diff -- reference` must stay empty (Requirement 2.9).
- Only the files the design lists are changed in `vite.config.ts` and `package.json`: the `jsdom` devDependency and `test` projects (task 1.1) and the `recorderAssets()` plugin (task 8.3).
- Manual smoke check, run by the maintainer after task 10 and not part of the task list because it cannot be done by a coding agent: in `pnpm dev`, and again after `pnpm build` and `pnpm preview`, record two pages of a small `https` site at `/archive` with `deepLink = false`. Confirm the recorder honours the start URL and the SPA location is not rewritten with a `#url=` hash. If the start URL is not honoured, set `RECORDER_DEEP_LINK` to `true` in `RecorderHost.svelte` and accept the hash (the design's defined fallback). Also follow the design's remaining smoke steps (two prefilled forms in order, upload one and skip one, replay at `/view/<rkey>`, three non-interfering worker registrations, signed-out redirect, stray `ui.js` request harmless).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3.1", "4.1", "6.1"] },
    { "id": 1, "tasks": ["1.2", "3.2", "3.3", "4.2", "4.3", "4.4", "6.2", "6.3", "6.4", "6.5", "6.6", "6.7", "6.8", "6.9", "8.1"] },
    { "id": 2, "tasks": ["3.4", "3.10", "3.12", "4.5", "6.10", "6.14", "6.16", "6.17", "6.20", "6.27", "8.2", "8.3", "8.4", "9.1", "10.1"] },
    { "id": 3, "tasks": ["3.5", "3.11", "3.13", "6.11", "6.15", "6.18", "6.21", "6.28", "8.5", "8.6", "9.2", "10.2"] },
    { "id": 4, "tasks": ["3.6", "6.12", "6.19", "6.22", "6.29", "10.3", "10.4"] },
    { "id": 5, "tasks": ["3.7", "6.13", "6.23", "6.30", "10.5"] },
    { "id": 6, "tasks": ["3.8", "6.24", "6.31"] },
    { "id": 7, "tasks": ["3.9", "6.25"] },
    { "id": 8, "tasks": ["6.26"] }
  ]
}
```
