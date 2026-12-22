# Bugfix Requirements Document

## Introduction

Two confirmed high-severity race conditions in the in-app archive recording and upload queue let the App create or attribute `at.archiving.session` records that do not match what the user actually did.

**Bug 1 — Skipping during an active submission can mark the next page as uploaded.** The queue's "Skip this page" button stays enabled while a submission from the same form is still running (`src/components/UploadForm.svelte`, lines 447-456). Skipping advances the queue (`src/app/archive/ArchiverView.svelte`, lines 366-370), but the in-flight `handleSubmit` keeps running and can still call `prefill.onUploaded` afterwards (`src/components/UploadForm.svelte`, lines 195-198). `handleUploaded` receives the page id of the finished entry but dispatches an id-less `markUploaded` action (`src/app/archive/ArchiverView.svelte`, lines 360-364), and the reducer applies that action to whichever entry is current when it arrives (`src/lib/archiving/queueReducer.ts`, lines 31-43 and 54-55). A reducer-level reproduction of the resulting state is recorded in clause 1.3.

**Bug 2 — The 60-second step timeout does not cancel the request it gives up on.** `step` races the operation against a timer (`src/components/UploadForm.svelte`, lines 104-123) but passes no abort signal and never cancels `fn()`; neither `uploadBlob` nor `createArchiveSession` accepts one (`src/lib/uploadSession.ts`, lines 64-69 and 122-133). On timeout the form reports a failure and re-enables the submit button (`src/components/UploadForm.svelte`, lines 201-205 and 448-450) while the original PDS request is still in flight. `createArchiveSession` calls `createRecord` without an `rkey`, so every call creates a new record; the original request and the retry can therefore both succeed and produce two records for one archived page.

Both defects are confined to the queue flow: `step` only applies its timeout when `prefill` is set (`src/components/UploadForm.svelte`, line 105), so the standalone `/upload` form is unaffected.

The existing suite (15 files, 215 tests) passes and `pnpm build` succeeds, because no test mounts `ArchiverView`, no test mounts `UploadForm` in prefill mode, and `src/lib/archiving/queueReducer.ts` has no test file at all. Asynchronous queue transitions are therefore entirely uncovered, and both defects must stay fixed under test rather than by inspection.

## Bug Analysis

### Current Behavior (Defect)

Observed in the queue phase of `ArchiverView` (`phase === "queue"`), with a recording that produced two or more archived pages.

1.1 WHEN a submission started from the queue's upload form is in flight THEN the system leaves the "Skip this page" button (`UploadForm.svelte`, line 452) and the "Home" button (`ArchiverView.svelte`, line 378) enabled, so the user can advance past the entry or leave the archiver while the PDS request keeps running.

1.2 WHEN the user presses "Skip this page" while a submission for that same entry is in flight THEN the system marks the entry `skipped`, moves `currentIndex` to the next pending entry, and keeps the submission running, so the submission can still create a record for the page the user just skipped.

1.3 WHEN an in-flight submission calls `onUploaded` after the queue has already advanced THEN the system applies `markUploaded` to the entry that is current at that moment rather than to the entry that completed. For the two-page queue `[p1, p2]`, the sequence `load → skip → markUploaded("at://…/p1rec")` yields `p1 = skipped (recordUri null)` and `p2 = uploaded (recordUri "at://…/p1rec")`.

1.4 WHEN the late `markUploaded` lands on a pending entry THEN the system marks that entry `uploaded` and advances past it without ever rendering or submitting its upload form, so the page is reported as published although nothing was uploaded for it.

1.5 WHEN the entry that the late `markUploaded` consumes is the last pending entry THEN the system sets `currentIndex` to `null`, `dispatch` switches to `phase === "summary"` (`ArchiverView.svelte`, lines 308-312), and the queue ends while pages the user never reviewed are counted as uploaded.

1.6 WHEN a late `markUploaded` is applied THEN the system records the completed page's AT-URI against the wrong entry, so the summary list and `summarize().recordUris` attribute that URI to a page it does not describe, and the skipped page's record — if the request succeeded — appears nowhere.

1.7 WHEN a step in the queue flow exceeds 60 seconds THEN the system rejects the `Promise.race` with a timeout error but does not abort `fn()`, so the original PDS request continues to completion unobserved.

1.8 WHEN "Creating the record" times out THEN the system shows "Creating the record failed: timed out after 60 seconds", sets `submitting = false`, and re-enables the submit button while the original `createRecord` request is still running.

1.9 WHEN the user retries after a record-creation timeout and the original request also succeeds THEN the system creates a second `at.archiving.session` record for the same archived page, because `createArchiveSession` sends no `rkey` and the server assigns a fresh one per call.

1.10 WHEN the original `createRecord` request succeeds after its timeout THEN the system never calls `onUploaded` for it, so the queue entry stays `pending` (or becomes `skipped`) and the created record is absent from the uploaded list and from the summary.

1.11 WHEN "Uploading the archive file" times out THEN the system leaves `archiveBlobRef` at `null` and re-uploads the file on retry, so a successful original upload leaves a blob on the PDS that no record references.

### Expected Behavior (Correct)

2.1 WHEN a submission started from the queue's upload form is in flight THEN the system SHALL prevent the user from advancing the queue or leaving the archiver, by disabling the queue's skip control and the archiver's "Home" navigation for the duration of the submission.

2.2 WHEN the user wants to abandon an entry whose submission is in flight THEN the system SHALL either keep the skip control disabled until the submission settles, or cancel the submission before marking the entry `skipped`, so that no PDS request for a skipped page outlives the skip.

2.3 WHEN a submission completes THEN the system SHALL apply its completion to the queue entry that the submission belongs to, identified by queue entry id, and SHALL NOT apply it to whichever entry happens to be current. For `load → skip → markUploaded(p1, "at://…/p1rec")`, `p1` SHALL be the only entry whose status and `recordUri` change.

2.4 WHEN a completion action names an entry that is no longer `pending`, or that is not the current entry THEN the system SHALL leave every entry's status and `recordUri` unchanged and SHALL NOT advance `currentIndex`.

2.5 WHEN a queue entry's upload form has never been submitted THEN the system SHALL NOT mark that entry `uploaded`, and SHALL NOT advance past it or enter the summary phase on its behalf.

2.6 WHEN the summary is shown THEN each AT-URI in `summarize().recordUris` SHALL belong to the entry it is listed against, and every record the App created during the queue SHALL be attributed to exactly one entry.

2.7 WHEN a step in the queue flow exceeds 60 seconds THEN the system SHALL cancel the underlying PDS request, by passing an abort signal through to the request, so the request cannot complete after the form has reported it as timed out.

2.8 WHEN a record-creation attempt times out and the user retries THEN the system SHALL create at most one `at.archiving.session` record for that archived page, however many times the step times out and is retried.

2.9 WHEN record creation cannot be proven to have been cancelled THEN the system SHALL reconcile the entry's state against the repository before offering a retry that creates a record, and SHALL report the already-created record as the entry's result instead of creating a second one.

2.10 WHEN a record is created for a queue entry THEN the system SHALL mark that entry `uploaded` with that record's AT-URI, including when the record was created by a request the form had already reported as timed out.

2.11 WHEN an archive-file upload times out THEN the system SHALL cancel the upload request, so a retry does not leave an unreferenced blob on the PDS.

2.12 WHEN a submission is in flight or a timeout has not yet been reconciled THEN the system SHALL tell the user what state the entry is in before the user can act, rather than presenting a plain retry over an unknown outcome.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a queue submission completes within the timeout and the user has not touched any control THEN the system SHALL CONTINUE TO mark the current entry `uploaded` with the returned AT-URI, drop its cached WACZ file, append the URI to the uploaded list, and advance to the next pending entry.

3.2 WHEN the user presses "Skip this page" while no submission is in flight THEN the system SHALL CONTINUE TO mark the current entry `skipped` with `recordUri = null`, invalidate the pending download token, drop the cached file, and advance to the next pending entry.

3.3 WHEN the queue advances past the last entry and earlier entries are still pending THEN the system SHALL CONTINUE TO wrap `nextPendingIndex` back to the first pending entry, and SHALL CONTINUE TO return `null` only when no entry is pending.

3.4 WHEN no entry is pending THEN the system SHALL CONTINUE TO enter the summary phase and report the uploaded, skipped, pending, and total counts from `summarize`.

3.5 WHEN the queue is in any state THEN the system SHALL CONTINUE TO render `progressLabel` as `"<currentIndex + 1> of <entries.length>"`, and `null` when `currentIndex` is `null`.

3.6 WHEN the upload form is used standalone at `/upload` (no prefill) THEN the system SHALL CONTINUE TO run each network step without the 60-second timeout and without step-name wrapping, show the success panel with the new record's AT-URI, and offer "Upload another" and "Back to home".

3.7 WHEN the upload form is used standalone THEN the system SHALL CONTINUE TO show the "← Back" and "Cancel" controls that navigate to `/`, and SHALL CONTINUE TO leave them enabled as they are today outside an active submission.

3.8 WHEN a submission fails for a reason other than a timeout, and the archive blob was already uploaded THEN the system SHALL CONTINUE TO retain `archiveBlobRef` and `coverBlobRef` so that a retry does not re-upload the files.

3.9 WHEN validation fails THEN the system SHALL CONTINUE TO set the per-field errors, leave `submitting` false, and make no network request.

3.10 WHEN the Bluesky post reference cannot be resolved THEN the system SHALL CONTINUE TO report the failure on the `bskyPostRef` field, stop the submission, and create no record.

3.11 WHEN a step fails THEN the system SHALL CONTINUE TO present the failure as "<step name> failed: <message>" in the error banner.

3.12 WHEN a page download fails or exceeds the archive size limit THEN the system SHALL CONTINUE TO show the download error with "Retry" and "Skip this page" for the failed download, and "Skip this page" alone for an oversized page.

3.13 WHEN the current queue entry changes THEN the system SHALL CONTINUE TO reuse a cached WACZ file when one exists for that page id, and otherwise download the page once.

3.14 WHEN unsaved work exists — recording with pages, finishing, or a queue with pending entries — THEN the system SHALL CONTINUE TO warn on `beforeunload`.

3.15 WHEN the user starts a new archive or discards a recording THEN the system SHALL CONTINUE TO delete the previous collection and reset the queue, cached files, uploaded URIs, and download state.
