# Requirements Document

## Introduction

This feature lets a signed-in user create web archives inside Archiving.at and publish each archived page as an `at.archiving.session` record. It adapts the Webrecorder "Create Archive Now" demo (`reference/create-archive-now`, read-only) to the Svelte app. The demo embeds the `<archive-web-page>` element from `@webrecorder/archivewebpage`. That element loads a page through a CORS proxy, records the traffic in a service worker, and produces a WACZ file on request.

When the user finishes archiving, the App produces one WACZ file per archived page. The App then walks the user through the existing upload form once per page, with every field pre-filled from the archive data. The user can edit the fields before each submission. Submission reuses the existing upload code in `src/lib/uploadSession.ts` and the validation in `src/lib/formValidation.ts`.

The CORS proxy is not built by this feature. The App uses the public Webrecorder proxy `https://cors-proxy.webrecorder.net/proxy/` by default, the same value the reference hardcodes (`reference/create-archive-now/src/archive-now.ts`, line 26), and lets the maintainer override it with the optional build-time variable `VITE_CORS_PROXY_PREFIX`. The public proxy is a third-party service that this project does not control. Building a project-owned proxy was deferred by the user and remains out of scope.

The feature also fixes an existing defect in the upload form. `UploadForm.svelte` binds `archiveDateCreatedAt` (and the optional `uploadedAt`) to a `datetime-local` input and sends the raw value, such as `2024-01-01T10:00`, which has no time zone. `validateFormFields` only checks that the value is non-empty. The lexicon requires an RFC 3339 `datetime` with a time zone, so the PDS can reject these records. This feature normalizes both values before submission, for `/upload` and for the new flow.

The feature also widens the `sameAs` validation. `isValidSameAsUri` in `src/lib/validation.ts` currently accepts `at://` and `https://` entries only, and an existing test asserts that `http://example.com` is rejected. The user decided that `http://` URLs are allowed, so that an archived `http` page can be published. The function is called by `validateFormFields` (`src/lib/formValidation.ts`) and by `resolveOriginalUrl` (`src/lib/archiveRecord.ts`), so the change also lets the record viewer pick an `http://` entry as the original URL.

The feature also makes the archive-file extension check in `validateFormFields` case-insensitive. The check currently reads `archiveFile.name.endsWith('.wacz')` in `src/lib/formValidation.ts`, so it rejects `.WACZ` and `Archive.Wacz` when the browser reports no accepted MIME type. The user decided that capital letters must be accepted in file names generally. Only upper-case letters are added: no other character and no other file-name rule changes. Generated file names such as `example.com-20240101T000000Z.wacz` contain the capitals `T` and `Z` and must therefore be valid.

Changes to existing files are limited to what this feature needs: the Prefill input and the date fix in `UploadForm.svelte` and its supporting `src/lib` code, the `http://` acceptance in `isValidSameAsUri` and the tests that assert the old behaviour, the case-insensitive `.wacz` extension check in `validateFormFields`, the route and button in `App.svelte`, and small changes to `vite.config.ts` and `package.json` that support this feature's goals (serving the recorder assets, adding the DOM test environment as a dev dependency, and adding its test project).

### Facts verified against the installed `@webrecorder/archivewebpage` 0.17.3 and `replaywebpage` 2.5.8

These facts shape the requirements. Each was read from `node_modules` source; the design phase must re-check any it depends on.

- `dist/embed/ui.js` registers the `<archive-web-page>` custom element (`src/ui/recordembed.ts`). The element accepts the properties `proxyPrefix`, `archivePrefix`, `coll`, `deepLink`, `sandbox`, `replaybase`, and `url`.
- The element defaults to `replaybase="./replay/"`. It registers a service worker named `sw.js` at that path, with the same path as scope. The path is resolved against the current page URL.
- `dist/embed/replay/sw.js` is the recording service worker. It is a different script from the replay-only worker at `static/replay/sw.js`, which the existing record viewer uses.
- The embed dispatches an `awp-finish` event (`detail.downloadUrl`) when the user presses Finish, and a `live-proxy-url-error` event (`detail.url`, `detail.status`) when the proxy fails to load a URL. The reference also listens to `window` messages of types `awp-finish`, `live-proxy-url-error`, `rate-limited`, `post-request-failed`, `page-loading` and `urlchange`.
- The service worker serves `./w/api/c/<coll>?all=1`, which returns `{ pages, size }`. Each page entry can carry `id`, `url`, `title`, `ts` (epoch milliseconds) and `favIconUrl`.
- The service worker serves `./w/api/c/<coll>/dl?format=wacz&pages=<ids>`. `pages=all` returns every page. A comma-separated list of page ids returns a WACZ containing only the resources tagged with those page ids (`src/sw/api.ts`, `src/sw/downloader.ts`).
- The WACZ format (https://specs.webrecorder.net/wacz/1.1.1/) is a ZIP package with `datapackage.json` and `pages/pages.jsonl`.
- The `at.archiving.session` lexicon limits `archiveFile` to 52,428,800 bytes and `coverImage` to 1,000,000 bytes. It requires `archiveDateCreatedAt` to be a `datetime` string. The lexicon "datetime" format is RFC 3339 with a time zone.

## Glossary

- **App**: The Archiving.at Svelte 5 single-page application.
- **Archiver_View**: The new signed-in route at which the user creates an archive. It hosts the Recorder.
- **Recorder**: The `<archive-web-page>` custom element supplied by `@webrecorder/archivewebpage`.
- **Recording_Worker**: The service worker `dist/embed/replay/sw.js` from `@webrecorder/archivewebpage`, which records traffic and serves the `w/api` endpoints.
- **Recording_Scope**: The URL path under which the Recording_Worker is registered and served (the Recorder's `replaybase`).
- **Existing_Replay_Scopes**: The paths `/replay/` and `/view/replay/`, which the existing record viewer uses.
- **CORS_Proxy**: An external HTTP endpoint, given as a URL prefix, through which the Recorder fetches pages from the live web. Its implementation is out of scope.
- **Default_CORS_Proxy**: The URL prefix `https://cors-proxy.webrecorder.net/proxy/`, a third-party public proxy that the App uses when `VITE_CORS_PROXY_PREFIX` is unset or empty.
- **Effective_CORS_Proxy_Prefix**: The value of `VITE_CORS_PROXY_PREFIX` when it is set to a non-empty value, otherwise the Default_CORS_Proxy.
- **Date_Normalizer**: The pure function that converts a `datetime-local` form value into an RFC 3339 date-time string with a time zone.
- **Collection**: The in-browser recording identified by a random `coll` id, held by the Recording_Worker.
- **Archived_Page**: One page entry of a Collection, with an id, a URL, an optional title, and a capture timestamp in epoch milliseconds.
- **Page_WACZ**: A WACZ file containing only the resources of a single Archived_Page.
- **Upload_Queue**: The ordered list of Archived_Pages, with their Page_WACZ files, that the user is stepping through after finishing.
- **Prefill**: The set of initial form values the App derives from an Archived_Page and its Page_WACZ.
- **Upload_Form**: The existing `UploadForm.svelte` component and the code it calls: `uploadBlob`, `resolveStrongRef` and `createArchiveSession` in `src/lib/uploadSession.ts`, and `validateFormFields` in `src/lib/formValidation.ts`.
- **Signed_In_User**: A user holding a restored OAuth session.
- **Page_Mapper**: The pure function that converts an Archived_Page into a Prefill.
- **Archive_Date_Range**: The instants from 0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z UTC, inclusive. It is the only range of instants the Page_Mapper produces for `archiveDateCreatedAt`.

## Requirements

### Requirement 1: Entry point and route

**User Story:** As a signed-in user, I want a clearly labelled way to start archiving from the home page, so that I can create an archive without leaving Archiving.at.

#### Acceptance Criteria

1. WHILE a Signed_In_User views the home page at `/`, THE App SHALL display exactly one visible, keyboard-focusable control with the text label "Archive a website".
2. WHEN the Signed_In_User activates the "Archive a website" control by click, tap, or the Enter key, THE App SHALL change the browser location to the Archiver_View route using `history.pushState`, render the Archiver_View within 500 ms, and not perform a full page reload.
3. IF no OAuth session exists when the Archiver_View route is requested, whether by direct URL entry, page reload, or browser back/forward navigation, THEN THE App SHALL replace the location with `/`, display the home page, and not render any Archiver_View content.
4. WHEN the user activates the Archiver_View control that returns to the home page, THE App SHALL navigate to `/` using `history.pushState` without a full page reload and render the home page within 500 ms.
5. THE Archiver_View SHALL display exactly one visible, keyboard-focusable control with a text label that returns the user to `/`.
6. THE App SHALL preserve the existing behaviour of the routes `/`, `/upload`, `/view/<rkey>` and the OAuth callback, so that all existing automated tests for those routes pass without modification, except for the date handling change in Requirement 8, criteria 8 to 10, the `http://` change in Requirement 8, criterion 12, and the case-insensitive `.wacz` extension check in Requirement 8, criterion 14.

### Requirement 2: Recorder assets and service worker isolation

**User Story:** As the maintainer, I want the recording assets served from the installed package without disturbing the existing viewer, so that both features work in the same origin.

#### Acceptance Criteria

1. WHEN the App is built, THE App SHALL emit `ui.js` and `replay/sw.js` as byte-identical copies of the files shipped in the installed `@webrecorder/archivewebpage` package version, with no hand-edited copies in the repository.
2. IF `ui.js` or `replay/sw.js` is missing from the installed `@webrecorder/archivewebpage` package at build time, THEN THE App SHALL fail the build and report an error that names the missing file.
3. WHEN the Archiver_View mounts, THE App SHALL register the Recording_Worker at a Recording_Scope that does not equal, contain, or lie inside any Existing_Replay_Scopes.
4. IF the Recording_Worker registration fails, THEN THE Archiver_View SHALL display an error indicating that the recorder could not start, and THE App SHALL leave the existing Existing_Replay_Scopes registrations unchanged.
5. WHEN the Archiver_View mounts and the custom element `archive-web-page` is not already defined, THE App SHALL load the Recorder script exactly once.
6. WHEN the Archiver_View mounts and the custom element `archive-web-page` is already defined, THE App SHALL NOT load the Recorder script again.
7. WHILE the user is on the home page or the record viewer route, and before the user has navigated to the Archiver_View in the current page session, THE App SHALL issue zero network requests for `ui.js`.
8. WHEN the user opens the existing record viewer after using the Archiver_View, THE record viewer SHALL replay its archive using the service worker registered at its Existing_Replay_Scope, and THE Recording_Worker SHALL NOT intercept any request issued by the record viewer.
9. THE App SHALL leave every file under `reference/` unmodified, as shown by an empty `git diff` for that directory.

### Requirement 3: CORS proxy configuration

**User Story:** As the maintainer, I want the Recorder to work out of the box with a default CORS proxy that I can override, so that archiving works without extra setup and a project-owned proxy can be adopted later.

#### Acceptance Criteria

1. THE App SHALL read the optional build-time environment variable `VITE_CORS_PROXY_PREFIX` as an override of the CORS_Proxy URL prefix.
2. WHEN `VITE_CORS_PROXY_PREFIX` is unset, is an empty string, or consists only of whitespace, THE App SHALL use the Default_CORS_Proxy as the Effective_CORS_Proxy_Prefix.
3. WHEN `VITE_CORS_PROXY_PREFIX` is set to a value that is a parseable URL, begins with `https://`, and ends in `/`, THE App SHALL use that value, unmodified, as the Effective_CORS_Proxy_Prefix.
4. WHEN the Archiver_View mounts and the Effective_CORS_Proxy_Prefix is valid, THE App SHALL pass the Effective_CORS_Proxy_Prefix, unmodified, to the Recorder as `proxyPrefix` and SHALL create exactly one Recorder element.
5. IF `VITE_CORS_PROXY_PREFIX` is set to a non-whitespace value that is not parseable as a URL, does not begin with `https://`, or does not end in `/`, THEN THE Archiver_View SHALL display a configuration error message that names `VITE_CORS_PROXY_PREFIX` and states that it must be an `https://` URL ending in `/`, and SHALL NOT create a Recorder element.
6. IF `VITE_CORS_PROXY_PREFIX` is invalid according to criterion 5, THEN THE App SHALL NOT fall back to the Default_CORS_Proxy, SHALL NOT send any network request to a CORS_Proxy URL, and SHALL keep all other views (Login, Upload, and Record viewer) functional.
7. THE App SHALL define the Default_CORS_Proxy URL in exactly one place in `src/`.

### Requirement 4: Starting an archive

**User Story:** As a signed-in user, I want to enter a URL and browse it so that every page I visit is recorded.

#### Acceptance Criteria

1. THE Archiver_View SHALL provide a text input for a start URL that accepts up to 2048 characters and a submit control.
2. WHEN the user submits a start URL of 1 to 2048 characters whose scheme is `http` or `https`, THE Archiver_View SHALL create a Recorder with a newly generated `coll` id that is unique among the `coll` ids generated in the current session, and with the submitted start URL.
3. IF the submitted start URL is empty, is longer than 2048 characters, is not a parseable URL, or has a scheme other than `http` or `https`, THEN THE Archiver_View SHALL display an inline error adjacent to the text input indicating the reason for rejection, SHALL NOT create a Recorder, SHALL retain the text the user entered in the input, and SHALL leave any existing Collection unchanged.
4. IF the user submits a valid start URL while a Collection exists, THEN THE Archiver_View SHALL display a confirmation prompt warning that the previous recording will be discarded and SHALL NOT create a new Recorder until the user confirms.
5. WHEN the user confirms the discard prompt, THE Archiver_View SHALL discard the existing Collection and create a Recorder for the submitted start URL.
6. WHEN the user cancels or dismisses the discard prompt, THE Archiver_View SHALL retain the existing Collection and SHALL NOT create a Recorder.
7. WHILE a Collection contains one or more Archived_Pages that have not been uploaded, THE Archiver_View SHALL register a `beforeunload` handler that prompts the user before the page unloads.
8. WHEN the Archiver_View unmounts, THE Archiver_View SHALL remove the `beforeunload` handler.

### Requirement 5: Recording feedback and errors

**User Story:** As a signed-in user, I want to see what has been captured and why a page failed, so that I know whether the archive is usable.

#### Acceptance Criteria

1. WHILE recording, WHEN the Recorder reports that a page has finished loading, THE Archiver_View SHALL update, within 1 second, the displayed count of Archived_Pages and the displayed list of their URLs so that both include that page.
2. WHEN the Recorder reports a `live-proxy-url-error` with status 403, THE Archiver_View SHALL display a message stating that the site blocked the request.
3. WHEN the Recorder reports a `live-proxy-url-error` with status 429 or a message of type `rate-limited`, THE Archiver_View SHALL display a message stating that the site is rate limiting requests.
4. WHEN the Recorder reports a `live-proxy-url-error` with a status from 501 to 599 inclusive, THE Archiver_View SHALL display a message stating that the site may be down or the URL invalid.
5. WHEN the Recorder reports a `post-request-failed` message, THE Archiver_View SHALL display a message stating that logging in to a site or using social media is not supported.
6. WHEN the Recorder reports a `live-proxy-url-error` with any status not covered by criteria 2 to 4 (including status 500 and a missing or non-numeric status), THE Archiver_View SHALL display a message stating that the page could not be loaded.
7. THE Archiver_View SHALL map each recorder error to its message with a pure function that takes the event type and status and returns the message, returning the same message for the same inputs and having no side effects.
8. IF the Recorder reports an error listed in criteria 2 to 6, THEN THE Archiver_View SHALL keep the previously displayed count and list of Archived_Pages unchanged and SHALL display the error message alongside them.

### Requirement 6: Per-page archive files

**User Story:** As a signed-in user, I want each page I archived to become its own WACZ file, so that each page is published as a separate archive session.

#### Acceptance Criteria

1. WHEN the Recorder dispatches `awp-finish`, THE Archiver_View SHALL request the list of Archived_Pages from the Recording_Worker at `./w/api/c/<coll>?all=1` inside the Recorder's frame.
2. WHEN the list of Archived_Pages is received, THE Archiver_View SHALL build the Upload_Queue with one entry per Archived_Page that has a non-empty id, in the order the Recording_Worker returned them, and SHALL exclude Archived_Pages that have no id.
3. WHEN an Upload_Queue entry becomes the current entry, THE Archiver_View SHALL download its Page_WACZ from `./w/api/c/<coll>/dl?format=wacz&pages=<page id>`, processing one entry at a time in queue order.
4. IF the Page_WACZ download returns a non-success HTTP status, fails with a network error, or receives no response within 120 seconds, THEN THE Archiver_View SHALL display an error for that entry indicating the download failed, SHALL offer a retry and a skip, and SHALL leave the other Upload_Queue entries unchanged.
5. WHEN a Page_WACZ download completes with a size of 52,428,800 bytes or less, THE Archiver_View SHALL create the Page_WACZ `File` with the MIME type `application/wacz` and a generated file name that consists only of the characters `a` to `z`, `A` to `Z`, `0` to `9`, `.` and `-`, begins with a letter or a digit, ends in `.wacz`, is at most 255 characters long, and contains no path separator (so the `T` and `Z` of the timestamp in `<host>-<YYYYMMDDTHHmmssZ>.wacz` are valid).
6. IF a Page_WACZ is larger than 52,428,800 bytes, THEN THE Archiver_View SHALL report that the page exceeds the archive size limit, SHALL NOT upload that Page_WACZ, and SHALL offer a skip.
7. IF the Archived_Page list is empty or contains no Archived_Page with a non-empty id, THEN THE Archiver_View SHALL create no Upload_Queue entries, SHALL display a message that nothing was archived, and SHALL offer to start a new archive.
8. IF the request for the list of Archived_Pages returns a non-success HTTP status, fails with a network error, or receives no response within 30 seconds, THEN THE Archiver_View SHALL display an error indicating the list could not be loaded, SHALL offer a retry and an option to start a new archive, and SHALL create no Upload_Queue entries.

### Requirement 7: Prefilled upload form

**User Story:** As a signed-in user, I want the upload form filled in with the correct data for each page, so that I only need to adjust details I care about.

#### Acceptance Criteria

1. WHEN an Upload_Queue entry becomes current, THE Upload_Form SHALL display with `title`, `sameAs`, `archiveDateCreatedAt` and `archiveFile` populated from the Prefill of that entry, replacing any values shown for the previous entry.
2. THE Page_Mapper SHALL set `title` to the Archived_Page title, or to the Archived_Page URL if the title is absent, empty, or contains only whitespace characters.
3. THE Page_Mapper SHALL set `sameAs` to a list containing exactly one item, the Archived_Page URL with a single trailing slash character removed if present.
4. THE Page_Mapper SHALL set `archiveDateCreatedAt` from the Archived_Page `ts`, expressed as an RFC 3339 UTC date-time that satisfies the lexicon `datetime` format and passes `validateFormFields`, when `ts` denotes an instant from 0001-01-01T00:00:00.000Z to 9998-12-31T23:59:59.999Z inclusive (the Archive_Date_Range). The range stops one day short of years 0000 and 9999 on each side so that `toDatetimeLocal` can render the result in every time zone.
5. IF the Archived_Page `ts` is absent, cannot be parsed as a date-time, or denotes an instant outside the Archive_Date_Range, THEN THE Page_Mapper SHALL set `archiveDateCreatedAt` to the time at which the Page_WACZ was created, in the same format as criterion 4. IF that creation time is itself outside the Archive_Date_Range, THEN THE Page_Mapper SHALL clamp it to the nearest bound of the Archive_Date_Range.
6. THE Page_Mapper SHALL set `archiveFile` to the Page_WACZ `File`.
7. THE Upload_Form SHALL allow the user to edit `title`, `sameAs` and `archiveDateCreatedAt`, and to replace `archiveFile`, before submission.
8. FOR ALL Archived_Pages with a non-blank title and a valid `http` or `https` URL, THE Prefill produced by the Page_Mapper SHALL pass `validateFormFields` with no errors, provided the Page_WACZ size is within the limit.
9. WHEN the user selects a different file for `archiveFile`, THE Upload_Form SHALL discard any previously retained blob reference for that field and use the newly selected file on submission.
10. IF the Page_WACZ size exceeds the limit enforced by `validateFormFields`, THEN THE Upload_Form SHALL display an error on the `archiveFile` field, disable submission until the user replaces the file with one within the limit, and keep the other Prefill values unchanged.

### Requirement 8: Submission through the existing upload approach

**User Story:** As a signed-in user, I want each page uploaded by the same process as a manual upload, so that the resulting records are consistent.

#### Acceptance Criteria

1. WHEN the user submits a Prefill-based form that passes the same field validation as the manual upload form, THE Upload_Form SHALL upload the Page_WACZ with `uploadBlob`, then resolve the Bluesky post reference with `resolveStrongRef` only if the form contains one, then create the record with `createArchiveSession`, in that order.
2. THE Upload_Form SHALL create records whose `$type` is `at.archiving.session` and whose fields conform to `lexicons/at/archiving/session.json`.
3. WHEN `createArchiveSession` returns successfully, THE Archiver_View SHALL display the AT-URI of the new record and mark the Upload_Queue entry as uploaded within 1 second.
4. IF `uploadBlob`, `resolveStrongRef`, or `createArchiveSession` returns an error, THEN THE Archiver_View SHALL keep the Upload_Queue entry as the current entry and not mark it uploaded, display an error message indicating which step failed, retain the entered form values and the already-downloaded Page_WACZ, and re-enable the submit control so the user can retry without re-downloading the Page_WACZ.
5. IF a submission step receives no response within 60 seconds, THEN THE Upload_Form SHALL treat that step as failed and apply the failure behaviour of criterion 4.
6. WHILE a submission is in progress, THE Upload_Form SHALL disable the submit control from the moment of submission until the submission succeeds or fails, so that one submission creates at most one record.
7. WHERE the Prefill input is absent, THE Upload_Form SHALL behave on the `/upload` route exactly as before, with the same fields, validation, and call sequence and no Upload_Queue interaction, except for the date handling defined in criteria 8 to 10, the `http://` acceptance defined in criteria 12 and 13, and the case-insensitive extension check defined in criterion 14.
8. THE Date_Normalizer SHALL convert a `datetime-local` value (`YYYY-MM-DDTHH:mm`, `YYYY-MM-DDTHH:mm:ss`, or `YYYY-MM-DDTHH:mm:ss.fff`), interpreted in the local time zone of the user's browser, into an RFC 3339 UTC date-time string ending in `Z`, and SHALL return a value that already has a time zone (`Z` or `±hh:mm`) as an equivalent RFC 3339 date-time.
9. WHEN the Upload_Form creates a record, whether from `/upload` or from a Prefill, THE Upload_Form SHALL set `archiveDateCreatedAt`, and `uploadedAt` when it is non-empty, to the Date_Normalizer output, so that each created record contains only RFC 3339 date-times with a time zone in those fields.
10. IF `archiveDateCreatedAt`, or a non-empty `uploadedAt`, cannot be parsed as a date-time, THEN `validateFormFields` SHALL report an error for that field and THE Upload_Form SHALL NOT start the upload.
11. THE App SHALL limit changes to existing files to the Prefill input, route and button in `UploadForm.svelte` and `App.svelte`, the date handling in criteria 8 to 10, the `http://` acceptance in criteria 12 and 13, the case-insensitive `.wacz` extension check in criterion 14, and small changes to `vite.config.ts` and `package.json` made only to serve the recorder assets (Requirement 2, criterion 1), add the DOM test environment as a dev dependency, and add its test project, and every existing automated test SHALL continue to pass, with test changes limited to those the date handling and the `http://` acceptance require, plus the new tests of Requirement 10, criterion 12.
12. THE function `isValidSameAsUri` SHALL return true for a string that starts with `at://`, `https://` or `http://` and has at least one character after the scheme, and SHALL return false for every other string, including the empty string.
13. WHEN `isValidSameAsUri` accepts `http://` entries, THE `validateFormFields` function and the `resolveOriginalUrl` function SHALL accept and return `http://` entries on the same basis as `https://` entries, so that Requirement 7, criterion 8 holds for both `http` and `https` Archived_Pages.
14. THE `validateFormFields` function SHALL accept an `archiveFile` whose name ends in `.wacz` in any letter case (for example `.WACZ`, `.Wacz` and `Archive.Wacz`) as satisfying the file-name extension alternative to an accepted MIME type, and SHALL report the `archiveFile` type error for a file whose MIME type is not accepted and whose name does not end in `.wacz` in any letter case, with no other character or file-name rule added or changed.

### Requirement 9: Moving through the queue

**User Story:** As a signed-in user, I want to move through the pages in order, skip some, and see my progress, so that I stay in control of what gets published.

#### Acceptance Criteria

1. WHILE the Upload_Queue has at least 1 entry, THE Archiver_View SHALL display the 1-based position of the current entry and the total number of entries in the form "position of total", where position is between 1 and total inclusive.
2. WHEN the current entry is marked uploaded or skipped, THE Archiver_View SHALL make the next entry in queue order that is neither uploaded nor skipped the current entry and update the displayed position within 500 ms.
3. WHEN the current entry is marked uploaded or skipped and no later entry in queue order is pending, THE Archiver_View SHALL select the earliest entry in queue order that is still pending.
4. WHEN every entry is uploaded or skipped, THE Archiver_View SHALL display a summary showing the number of uploaded entries, the number of skipped entries, and the AT-URI of each created record, one per uploaded entry.
5. WHEN the summary is displayed, THE Archiver_View SHALL offer an action to start a new archive and an action to return to `/`.
6. WHEN the user activates the action to start a new archive, THE Archiver_View SHALL discard the current Upload_Queue and display the screen for entering a new archive.
7. THE Archiver_View SHALL maintain the queue state with a pure reducer whose operations are: load entries, mark uploaded, skip, and select the next entry.
8. FOR ALL sequences of mark-uploaded and skip operations, THE reducer SHALL keep each entry in exactly one state of pending, uploaded, or skipped, and the sum of pending, uploaded, and skipped entries SHALL equal the total number of loaded entries.

### Requirement 10: Testability and verification

**User Story:** As the maintainer, I want the logic to be unit tested without a browser service worker, so that regressions are caught automatically.

#### Acceptance Criteria

1. THE App SHALL implement the Page_Mapper, the recorder error message mapping, the queue reducer, the proxy configuration check, the start-URL validation, and the Date_Normalizer as pure functions in `src/lib/`, with no access to the DOM, the network, or a service worker. Each function SHALL have unit tests in the existing Vitest setup covering at least one valid input, one invalid input, and one boundary input. The tests for the proxy configuration check SHALL cover at least: unset, empty and whitespace-only values resolving to the Default_CORS_Proxy; a valid override resolving to the override unmodified; and invalid overrides (not parseable, not `https://`, not ending in `/`) resolving to a configuration error with no fallback to the Default_CORS_Proxy.
2. THE App SHALL access the Recording_Worker API (page list and Page_WACZ download) only through a function supplied by the caller as a parameter or component prop, with the real implementation as the default, so that tests can substitute a fake without patching global objects.
3. THE test suite SHALL include a property test that runs at least 100 generated Archived_Pages satisfying Requirement 7.8 and asserts that the Page_Mapper output for each passes `validateFormFields` with no validation errors.
4. THE test suite SHALL include a property test that runs at least 100 generated action sequences and asserts that the queue reducer invariant in Requirement 9.8 holds after every action.
5. THE test suite SHALL include a test that, for every entry in Existing_Replay_Scopes, asserts that neither the Recording_Scope nor that entry is equal to or a path prefix of the other.
6. THE test suite SHALL include a component test for the Archiver_View that supplies a fake Recorder and a fake Recording_Worker API returning at least 2 pages, and asserts this order of observable events: start, finish, prefilled form for the first page, upload of the first page, prefilled form for the second page, upload of the second page, summary.
7. WHEN `pnpm test --run` is executed with network access disabled and no service worker registered, THE test suite SHALL complete with exit code 0, and any outbound network request attempted by a test SHALL fail that test.
8. IF the fake Recording_Worker API returns an error in the Archiver_View component test, THEN THE test suite SHALL assert that the Archiver_View shows an error indication for the affected page, performs no upload for that page, and keeps the remaining queue entries unchanged.
9. THE test suite SHALL include unit tests for the Date_Normalizer and for the Upload_Form date handling that assert: a `datetime-local` value without a time zone is converted to an RFC 3339 UTC string ending in `Z` for a fixed non-UTC test time zone; a value that already has `Z` or `±hh:mm` stays a valid RFC 3339 date-time for the same instant; an unparseable value produces a `validateFormFields` error and no upload call; and the record passed to `createArchiveSession` from both the manual form and a Prefill contains `archiveDateCreatedAt`, and `uploadedAt` when set, in RFC 3339 with a time zone.
10. THE test suite SHALL include a property test that runs at least 100 generated `datetime-local` values and asserts that the Date_Normalizer output is a valid RFC 3339 date-time with a time zone.
11. THE test suite SHALL include unit tests for `isValidSameAsUri` that assert `http://example.com` returns true, `https://example.com` and `at://did:plc:abc/col/rkey` still return true, and the bare schemes `http://`, `https://` and `at://` and the empty string return false. THE existing test in `src/lib/validation.test.ts` that asserts `http://` is rejected, and the property test in that file whose scheme set is `at://` and `https://`, SHALL be updated to the new behaviour, and the property test in Requirement 10, criterion 3 SHALL generate both `http` and `https` Archived_Pages.
12. THE test suite SHALL include unit tests for the `validateFormFields` archive-file extension check that assert: names ending in `.wacz`, `.WACZ`, `.Wacz` and `Archive.Wacz` with an unaccepted MIME type produce no `archiveFile` error; names that do not end in `.wacz` in any letter case (for example `archive.zip`, `archive.wacz.txt` and `archive`) with an unaccepted MIME type produce the `archiveFile` type error; and every existing test of `validateFormFields` continues to pass without modification.
