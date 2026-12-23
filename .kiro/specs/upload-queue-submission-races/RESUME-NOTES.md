# PAUSED — upload-queue-submission-races (bugfix spec)

Temporary working note. Delete it once the spec reaches the tasks phase.

Paused: 2026-12-21. Spec id `a66d09d5-50bc-4052-ba2f-d45b7fbebf82`, workflow `requirements-first`, type `bugfix`.

## Phase status

| Phase | State | Artifact |
|---|---|---|
| 1. Bug requirements | **Complete**, format-validated | `bugfix.md` |
| 2. Design | **Not started** — run was cancelled before any file was written | none |
| 3. Tasks | Not started | none |

No code changes have been made. Nothing is half-written: `bugfix.md` is complete and
passes `validate_spec_format`, and there is no partial `design.md` to clean up or
reconcile. Resuming is a clean restart of phase 2.

## How to resume

Ask Kiro: **"Resume the upload-queue-submission-races bugfix spec at the design phase."**

The design phase needs the prompt below re-issued to the bugfix workflow. It is recorded
verbatim so the resumed run covers the same ground as the cancelled one.

> Create the design document for the existing bugfix spec "upload-queue-submission-races".
> Read `bugfix.md` first and design against its Current/Expected/Unchanged Behavior clauses.
>
> **Bug 1 — skip/navigate during an in-flight submission mis-targets the next queue entry.**
> Cover both halves: (a) make completion actions carry the queue entry id so
> `queueReducer.complete()` verifies the target entry and no-ops a completion for an entry
> that is no longer in that state, instead of applying it to `state.currentIndex`;
> (b) prevent the triggering interaction — disable Skip and Home navigation while a
> submission is active. Be explicit about which is the primary correctness fix and which is
> defense in depth, and about what happens to a late completion for an already-skipped entry
> (the skipped page must not silently publish; the next page must stay pending).
>
> **Bug 2 — the 60s timeout neither cancels the operation nor prevents duplicate records on
> Retry.** Design real cancellation via `AbortSignal` threaded through `step` into
> `uploadBlob` and `createArchiveSession` (`src/lib/uploadSession.ts`), plus idempotency so a
> Retry after a timeout cannot create a second record for the same archived page (e.g. a
> deterministic rkey derived from stable page data, and/or reconciliation of record state
> before Retry is offered). Consider what the atproto `createRecord` call needs: whether a
> deterministic rkey plus a validating PDS gives the right semantics, and what happens if the
> original request did in fact succeed after the timeout. Verify the actual signatures of the
> PDS/agent calls in the workspace before specifying API changes.
>
> Also address the regression-coverage gap recorded in `bugfix.md`: `queueReducer.ts` has no
> test file, `UploadForm.test.ts` only tests pure helpers, and nothing mounts `ArchiverView`.
> Specify the testing approach for the async queue transitions and the timeout/cancellation
> path, including the property-style checks from the bug conditions.
>
> Keep the three Medium/Low review findings out of scope.

After design is approved, run the tasks phase, then execute tasks.

## Scope boundary

**In scope — the two High findings only:**
1. Skipping during submission can mark the next page as uploaded.
2. The 60-second timeout does not cancel publication and can create duplicate records.

**Explicitly out of scope** (from the same review; do not let the resumed run pull these in):
- Long archived URLs exceeding the `sameAs` 128-grapheme / 1,280-byte lexicon limits.
- The `/archive` route rendering nothing when `did` is set but `session` is not yet restored.
- Detached recorder custom elements retaining global `window` listeners.

## Source anchors verified during phase 1

Line numbers were re-confirmed against the workspace, not copied from the review.

| Claim | Location |
|---|---|
| Skip button has no `disabled` binding; submit does | `src/components/UploadForm.svelte` 447-456 (452 skip, 448-450 submit) |
| Home navigation enabled throughout the queue phase | `src/app/archive/ArchiverView.svelte` 378 |
| In-flight submission calls `prefill.onUploaded` after completion | `src/components/UploadForm.svelte` 195-198 |
| `handleUploaded` takes the page id but dispatches an id-less action | `src/app/archive/ArchiverView.svelte` 360-364 |
| `handleSkip` advances the queue without touching the submission | `src/app/archive/ArchiverView.svelte` 366-370 |
| `complete()` applies the action to `state.currentIndex` | `src/lib/archiving/queueReducer.ts` 31-43, 54-55 |
| `dispatch` jumps to the summary phase when `currentIndex` becomes null | `src/app/archive/ArchiverView.svelte` 308-313 |
| `step` races a timer, passes no signal, never cancels `fn()` | `src/components/UploadForm.svelte` 104-123 |
| Timeout re-enables submit while the request continues | `src/components/UploadForm.svelte` 201-205 |
| Timeout applies only in prefill (queue) mode | `src/components/UploadForm.svelte` 105 |
| `uploadBlob` / `createArchiveSession` accept no abort signal; `createRecord` sends no `rkey` | `src/lib/uploadSession.ts` 64-69, 122-133 |

## Reproduction already confirmed

Bug 1's mis-targeting was reproduced directly against the reducer with a throwaway vitest
file (since deleted). With a two-page queue, `load([p1,p2]) -> skip -> markUploaded("at://…/p1rec")`
leaves `p1 = skipped (recordUri null)`, `p2 = uploaded (recordUri "at://…/p1rec")`,
`currentIndex = null` — so the queue drops straight into the summary and `p2`'s form is never
rendered. This is recorded as clause 1.3 in `bugfix.md`; it is sharper than the original review.

## Bug conditions (derived in phase 1, kept out of bugfix.md)

```pascal
// Bug 1
FUNCTION isBugCondition1(X)   // X = (queue, entryId, submissionInFlight, userAction)
  RETURN X.submissionInFlight(X.entryId) AND X.userAction IN { skip(X.entryId), navigateHome }
END FUNCTION

// Property: Fix Checking — completion targets its own entry
FOR ALL X WHERE isBugCondition1(X) DO
  state' <- reduce(X.queue, markUploaded(X.entryId, uri))
  ASSERT changedEntries(X.queue, state') SUBSET_OF { X.entryId }
     AND statusOf(state', e) = "pending" FOR ALL e never submitted
END FOR

// Bug 2
FUNCTION isBugCondition2(X)   // X = (step, elapsedMs, prefillMode)
  RETURN X.prefillMode AND X.elapsedMs > 60_000
END FUNCTION

FOR ALL X WHERE isBugCondition2(X) DO
  ASSERT requestAborted(X.step)
     AND recordsFor(page) <= 1 AFTER any number of retries
END FOR

// Preservation: FOR ALL X WHERE NOT (isBugCondition1(X) OR isBugCondition2(X)): F(X) = F'(X)
```

## Workspace state at pause

- Branch `archive-now`, HEAD `604e713 Add Edge function to hopefully handle proxy`.
- `git status --short`: ` M README.md` (pre-existing, unrelated to this work) and the
  untracked spec folder.
- No source file was created, modified, or deleted by this workflow.
- `pnpm test --run` passed at review time: 15 files, 215 tests — which proves little here,
  because no test mounts `ArchiverView` or `UploadForm` in prefill mode, and
  `queueReducer.ts` has no test file at all.
