# Feature: Auto-Apply Engine (Greenhouse, BullMQ Worker)

> **PRD mapping:** FR-16, FR-17, FR-18, FR-19, FR-20 (incl. FR-20a stale-posting, FR-20b rate-limit), FR-21; §7.4 (submission flow, steps 1–7); §6.5 (auto-apply engine); §3 success metrics (right-swipe→submitted ≥ 80%, blocked-rate ≤ 15%, engine reliability ≥ 95%).
> **Depends on:** `00-architecture.md` (Greenhouse facts §3, data model §4 `applications`/`postings`/`profiles`/`companies`/`swipe_ledger`, Profile shape §5, events §6, env §7, dependency graph §8); **`10-feature-greenhouse-submission-spike.md` — HARD GATE** (this spec implements the request recipe spike `10` verifies; it must not be built until `10` returns **GO**); `11` (auth — session-scoped user, `users.arm`); `12` (resume → versioned `profiles.structured_json`); `19` (legal/consent — L-3 consent gate blocks first submission).
> **Hands off to:** `16` (EOD digest — consumes `applications` where `state = submitted` + `gh_response_id`); analytics dashboard (`18`) consumes the events below.
> **Implementation wave:** **Wave 2** (after `10` GO + `11` + `12`; parallel with `16`).

This spec is the **production** apply worker. It turns a right-swipe into a genuinely submitted Greenhouse application — async, off the swipe request path, via Redis + BullMQ. It reimplements the verified recipe from `10` properly (queue, retry/backoff, our own completeness validation, the FR-18 approval flow); it does **not** reuse the throwaway spike script.

---

## Problem

The product's entire core promise — "swipe right and the application is genuinely submitted for you" — lives in this worker. The swipe itself must stay instant (a UI gesture), so submission is decoupled onto a queue. The hard part is not the HTTP call; it is everything Greenhouse does **not** do for us: per `00` §3, **Greenhouse does not validate required fields server-side and returns 2xx even when fields are missing.** Therefore completeness is **our** responsibility — the *blocked* state is something we decide before POST, not a server rejection — and the 2xx response's `id`/timestamp is merely our confirmation artifact. Get this wrong and the product silently reports "submitted" for applications that are incomplete, mis-answered, or fabricated — exactly the dishonesty FR-18/FR-19/FR-29 exist to prevent, and exactly what corrupts the retention metric (a treadmill of fake progress is not the hypothesis under test).

A second problem is truthfulness and consent: knockout questions (work authorization, sponsorship) must be answered from the verified profile and never guessed (L-5), no AI free-text may reach an employer without the user seeing and approving it (FR-18, FR-29), and no submission may occur before the user's L-3 consent is on record. The worker is where all of these obligations are enforced or violated.

---

## Scope

### In scope
- A BullMQ worker on the `apply` queue (FR-16). Per `00` §8.1, this spec owns **only** the apply queue + worker; it consumes jobs that spec `14` enqueues **after its swipe-txn commit** (via the transactional outbox, deterministic `jobId = apply:{user_id}:{posting_id}`). The cap check, `swipe_ledger` decrement/row-creation, swipe insert, swipe events, the arm branch, and the `profile_version` snapshot are **all owned by `14`** — not re-implemented here.
- **Completeness pre-validation** (the core of this spec, since Greenhouse won't): given `posting.required_questions_json`, classify each required question as **satisfied-by-profile**, **needs-free-text**, or **unanswerable-safely**, then decide **submit** vs **blocked** *before* any POST.
- Mapping the snapshotted `structured_json` (`00` §5) to the verified Greenhouse payload (the recipe from `10`): structured fields direct, resume file part (multipart), knockout questions from the profile.
- The FR-18 free-text approval handshake: LLM drafts required free-text, user reviews & approves before send, `freetext_approved` emitted; nothing unapproved is submitted.
- Submission to the verified endpoint, **gated on `companies.submit_authorized = true`** and **arm A only** (arm B never auto-submits — see UX/Technical).
- Outcome recording per attempt (FR-21): `submitted` (+ `gh_response_id`), `blocked` (+ `blocked_reason`), `skipped_closed`, `failed`; attempt counter; the matching event for each.
- Retry/backoff (FR-20): exponential backoff for network/5xx (max 3 attempts); explicit HTTP **429** handling with provider-respecting backoff (re-queue, **not** a hard failure); global rate limiter shared with ingestion (FR-20b).
- Stale-posting re-check (FR-20a): re-verify the posting is open immediately before POST; `skipped_closed` if `closed_at` set or 404.
- Idempotency against `applications UNIQUE(user_id, dedupe_key)` (FR-11a) so duplicate enqueues cannot double-submit.

### Out of scope
- The swipe gesture UI, card rendering, and cap mechanics themselves — owned by `14` (this spec only consumes `swipe_ledger` and the swipe-right signal).
- The resume parser and profile editor (`12`) — this spec consumes a finished, versioned `profiles` row by `profile_version`.
- Ingestion, matching, dedupe-key computation, feed (`13`) — this spec consumes `postings` and the precomputed `dedupe_key`.
- The EOD digest rendering/sending (`16`) and inbound email confirmation capture (FR-23/24) — this spec produces `state = submitted` + `gh_response_id`; `16` reads it. The Greenhouse API response is the **only** confirmation this spec records (FR-22 primary artifact).
- Optional Greenhouse questions — **skipped in v0** (FR-18). Only required questions drive submit/blocked.
- CAPTCHA / headless-browser / account-linking (L-2) — a board requiring CAPTCHA is **dropped from the whitelist** (`submit_authorized = false`), never solved.
- Establishing/expanding the `submit_authorized` whitelist and storing board keys — that is `10`'s data product; this spec only **reads** `GREENHOUSE_BOARD_KEYS` (`00` §7) and the `companies.submit_authorized` flag.
- AI cover letters / tailored resumes (deferred, `00` §9).

---

## UX Notes

The worker is server-side; its user-visible surfaces are three, all in the existing React client:

1. **Free-text approval confirm sheet (FR-18).** When a right-swipe's completeness check finds required free-text, the user must approve the LLM draft before anything is sent. Two presentations, configurable:
   - **Inline on swipe-right** — a quick confirm sheet showing each required free-text question + the editable AI draft, an **Approve & submit** action, and an **Edit** affordance. Approval emits `freetext_approved` and only then does the job proceed to POST.
   - **Batched review** — right-swipes with pending free-text park in a "Needs your review" queue; the user clears them in one sitting. Same approval semantics.
   - The draft is always **editable** and clearly labeled as an AI suggestion. No question is answered for the user silently. If the sheet is dismissed/abandoned, the application stays **pending approval** (not submitted) — see Edge Cases.
2. **Blocked-application surfacing (FR-19, FR-29).** When the worker marks `state = blocked`, the app shows the application in the Applications view (`17`) with an honest, human-readable `blocked_reason` (e.g. "This role required a demographic question we can't answer for you" / "This role required an assessment we can't complete in v0"). Blocked is a **first-class** state, never masked as submitted, and counts against right-swipe→submitted (`00` §6).
3. **Skipped-closed notice (FR-20a).** When a posting closes between swipe and POST, the app shows a non-alarming notice ("This role closed before we could apply — no application was sent") and records `state = skipped_closed`. The user is never falsely told "submitted."

**Arm split (governs whether any of this runs):**
- **Arm A (auto-apply)** — the full flow above: enqueue → worker → genuine Greenhouse submission.
- **Arm B (manual-link control)** — the worker **does not run**. On swipe-right, arm B instead **opens the real application link** (`postings.url`) for the user to submit manually; no job is enqueued, no Greenhouse POST occurs, no `application_submitted` is emitted by this engine. This is the control arm that makes automation's effect on W4 retention falsifiable (`00` §6). The branch is decided by `users.arm` **in `14`'s swipe handler** (which owns the route per `00` §8.1), before any enqueue — arm B simply writes no outbox row.

---

## Acceptance Criteria

- [ ] **Hard gate honored.** No code in this spec is built/merged until `10` records a **GO** verdict and a verified `greenhouse-request-recipe.md`; the worker implements that recipe (URL template, HTTP Basic auth with board key as username + empty password, multipart field names for mapped fields + resume part, JSON body shape) — not a re-discovery.
- [ ] **Arm B never auto-submits.** For a user with `users.arm = 'B'`, a right-swipe enqueues no `apply` job and produces no Greenhouse POST and no `application_submitted` event; instead the client receives the real `postings.url` to open. (Test: arm-B right-swipe → 0 jobs on the `apply` queue, 0 outbound Greenhouse POSTs.)
- [ ] **Authorization gate enforced, re-read at POST time (`00` §4).** The worker re-reads `companies.submit_authorized` **at POST time (not enqueue time)**, so a key lapse between enqueue and submit halts the submission. It refuses to POST to any board where `submit_authorized = false`; such an application is recorded `blocked` (reason: not-authorized) and never produces a Greenhouse POST. (Test: flip `submit_authorized = false` after enqueue → `blocked`, 0 outbound POSTs.)
- [ ] **Consent gate enforced in the worker (L-3, `00` §8.1).** A user without a current recorded consent (`profiles.consent_version`/`consent_at` per `19`) cannot have any application submitted. The missing-consent case is decided **in the worker** and recorded as a first-class `applications.state = 'blocked'` (reason: no-consent), surfaced in-app — **never** a silent swipe-time reject (the swipe still recorded intent in `14`). No Greenhouse POST occurs. (Test: enqueue for a consent-less user → one `blocked` row, reason no-consent, 0 outbound POSTs.)
- [ ] **Snapshot, not live, profile.** The application is built from the `profile_version` snapshotted at swipe time. Editing the profile (a new `profiles` version) after enqueue does **not** change an in-flight job's payload, and never alters an already-`submitted` application (FR-7a). (Test: enqueue, then create a new profile version with a different name; the submitted payload carries the snapshotted name.)
- [ ] **Completeness pre-validation runs before POST.** Each required question in `posting.required_questions_json` is classified satisfied-by-profile / needs-free-text / unanswerable-safely, and the submit-vs-blocked decision is made **before** any HTTP POST is issued. (Assert ordering: the POST call is never reached for a job that classifies any required question as unanswerable.)
- [ ] **Unanswerable required → blocked, never POSTed.** An application whose posting has a required question that maps to no profile field and is not safe to free-text (demographic, sponsorship with no profile value, salary expectation with no profile value) or requires a document/assessment v0 can't supply is recorded `state = blocked` with a `blocked_reason`, surfaced in-app, and **never POSTed** to Greenhouse. (Test: a posting with a required demographic question yields `blocked` and zero outbound POSTs.)
- [ ] **No unreviewed free-text reaches Greenhouse.** No POST containing an LLM-drafted free-text answer is issued unless a `freetext_approved` event was logged for that application first. (Test: a posting with a required free-text question is never POSTed while approval is pending; after approval, the POSTed body contains exactly the approved text.)
- [ ] **Knockout truthfulness (L-5).** Work-authorization and other knockout questions in the payload are sourced from `profiles.structured_json` (`work_auth` etc.), never defaulted or fabricated.
- [ ] **Stale-posting catch (FR-20a).** If `closed_at` is set or the role 404s on the pre-POST re-check, `state = skipped_closed`, the user is informed, and no false "submitted" is recorded. (Test: close the posting after enqueue → `skipped_closed`, 0 successful submissions.)
- [ ] **Duplicate guard (FR-11a).** A second enqueue for the same `(user_id, dedupe_key)` does not produce a second Greenhouse POST; idempotency rests on `applications UNIQUE(user_id, dedupe_key)`. (Test: enqueue the same logical role twice → exactly one POST, one `submitted` row.)
- [ ] **Retry/backoff (FR-20).** Network errors and 5xx retry with exponential backoff up to 3 attempts; after 3 exhausted attempts, `state = failed`. Each attempt increments `applications.attempts`.
- [ ] **429 is not a hard failure (FR-20b).** An HTTP 429 triggers provider-respecting backoff and a re-queue (respecting `Retry-After` if present); it does not, by itself, mark the application `failed`, and the global limiter throttles further sends.
- [ ] **Confirmation recorded on success (FR-21/FR-22).** A 2xx that also passed our completeness check yields `state = submitted`, with `gh_response_id` + `submitted_at` stored from the response. A 2xx whose completeness check had flagged a missing required field must have been caught **before** POST (blocked) and so cannot occur here.
- [ ] **Per-attempt outcome events (`00` §6).** Each terminal outcome emits exactly the canonical event tagged with `arm`: `application_submitted` | `application_blocked` | `application_skipped_closed` | `application_failed`; free-text approval emits `freetext_approved`. No invented event names.
- [ ] **No secret leaks.** Board keys are read only from `GREENHOUSE_BOARD_KEYS` env (`00` §7), never logged (redacted), never written to `applications`/`events`/artifacts.

---

## Edge Cases

- **User edits profile after enqueue.** Use the **snapshotted** `profile_version` captured at swipe time; never re-read the live latest profile. A post-enqueue edit creates a new version that future swipes use, but the in-flight job and any already-`submitted` row are immutable (FR-7a).
- **Board key invalid / revoked mid-run.** The POST returns 401/403. Do **not** retry as if transient and do **not** silently fail-loop: record `state = failed` (auth) for that application, flag the board for operator attention, and treat persistent 401/403 as a signal to flip `companies.submit_authorized = false` (matches `10`'s L-1 negative signal). Distinguish from a transient 5xx.
- **Partial multipart upload failure** (resume part starts but connection drops / incomplete body). No confirmed 2xx ⇒ never `submitted`. **Decision (binding, in-spec):** distinguish two cases. (a) A *clean* transport failure where the request demonstrably did not reach the employer (e.g. connection refused / DNS / TLS handshake failure before any bytes of the body were sent) is a true transient — retry under the FR-20 policy (max 3) with the full multipart re-sent. (b) An *ambiguous* partial failure where a prior attempt's outcome is **genuinely unknown** (body partially sent, response never received) — **do NOT retry**; record `state = failed`. Rationale: because Greenhouse may not dedupe, a retry risks a duplicate submission at the employer; we favor *no duplicate submission* over a *possibly-confirmed resend*. This slightly caps engine-reliability (a confirmed-but-unreported submit may be miscounted `failed`) but protects the user from double-applying — an acceptable, deliberate tradeoff. Never record `submitted` without a clean 2xx + completeness pass.
- **Duplicate enqueue.** Two `apply` jobs for the same `(user_id, dedupe_key)` (e.g. retry storm, double client request). The `applications UNIQUE(user_id, dedupe_key)` constraint is the source of truth: the second job no-ops on the unique violation and emits nothing new; at most one Greenhouse POST occurs.
- **Free-text approval abandoned.** The user opens the confirm sheet but never approves (dismisses, closes the app). The application stays **pending approval** — it is **not** submitted, **not** failed, and emits **no** `freetext_approved`. It surfaces in the batched "Needs your review" queue until approved or expired per product policy; no AI text reaches Greenhouse.
- **Posting closes between pre-check and POST.** Even after the FR-20a re-check passes, the role may close milliseconds before the POST, or Greenhouse may 404 at POST time. Treat a 404/closed response at POST as `skipped_closed` (not `failed`, not a false `submitted`); inform the user.
- **429 storm.** Sustained rate limiting across many queued jobs. The shared global limiter (FR-20b) throttles the whole `apply` worker; individual jobs re-queue with provider-respecting backoff rather than each marking `failed`. The queue drains slowly but honestly; no IP block, no false failures.
- **Greenhouse 2xx but our completeness check had flagged a missing required field — assert ordering.** This must be **impossible** by construction: completeness validation runs and can set `blocked` strictly **before** the POST is issued. A job that would have produced a 2xx-but-incomplete application is caught and `blocked` first, so it is never POSTed. If a code path could reach POST with an unsatisfied required field, that is a defect — the worker asserts the ordering (validate → decide → only-then POST) and fails closed (block) on any classification gap rather than submitting.
- **Knockout answer would be a fabrication.** If honoring a knockout truthfully from the profile is not possible (the field is absent and cannot be safely defaulted), the question is *unanswerable-safely* → `blocked`. Never guess to get past a knockout (L-5).

---

## Technical Notes

**Enqueue boundary (`00` §8.1).** The swipe endpoint, cap refill/check, `swipe_ledger` decrement + lazy row creation, the `swipes` insert, the swipe events, and the **arm branch** are all owned **entirely by spec `14`** — this spec does **not** re-implement them. For arm A, `14` writes an apply-intent outbox row in the swipe transaction and, **after commit**, a relay enqueues `apply(user_id, posting_id, profile_version)` onto this spec's BullMQ `apply` queue with a deterministic `jobId = apply:{user_id}:{posting_id}` (queue-layer dedupe atop the DB unique constraint). The `profile_version` snapshot is taken at swipe time by `14` and carried on the job. **Spec `15` begins when the worker consumes that enqueued apply job (after `14`'s commit)** — it owns only the `apply` queue + worker. All apply-gating below (duplicate, posting-open re-check, `submit_authorized`, consent, completeness, free-text approval) lives in the **worker**, never in the swipe endpoint, and records a first-class `applications.state` (e.g. `blocked`) — never a silent swipe-time reject.

**Worker steps (`00` §7.4 steps 2–7):**
1. Load the snapshotted `profiles` row (by `profile_version`) and `posting.required_questions_json`. **Re-check posting open** (FR-20a) → `skipped_closed` if closed/404, notify, stop.
2. **Consent gate in the worker (L-3, `19`; `00` §8.1).** Verify consent is present (`profiles.consent_version`/`consent_at`, current per `assertConsentCurrent`). If absent/stale → `state = blocked` (reason: no-consent), surface, stop — **not** a swipe-time reject (the swipe always recorded intent in `14`). Then verify `companies.submit_authorized = true` (re-read at POST time, see step 6) and that a key exists in `GREENHOUSE_BOARD_KEYS` for the board token. If not → `blocked` (not-authorized), do not POST.
3. **Completeness pre-validation** (below) → decision: `submit` | `blocked` | `needs-approval`.
4. If any required free-text → request LLM draft (Claude, no-training path per `00` §2/§7), surface for approval (FR-18). Hold the job until `freetext_approved` is logged (or it stays pending). Skip optional questions.
5. If any required question is *unanswerable-safely* → `state = blocked` + `blocked_reason`, surface, stop.
6. Else **re-read `companies.submit_authorized` at this POST-time moment** (`00` §4 — not the enqueue-time value); if it has lapsed to `false` → `blocked` (not-authorized), stop. Otherwise map → submit (multipart, resume attached) via the verified recipe, respecting the global rate limiter.
7. Record outcome + emit the arm-tagged event.

**Completeness pre-validation (the part Greenhouse does NOT do — `00` §3).** For each entry in `required_questions_json`, classify into one of three buckets and decide:
- **satisfied-by-profile** — maps to a known `structured_json` field (name, email, phone, location, `work_auth`, education, experience, skills, links) or the resume file part. → fill directly.
- **needs-free-text** — a required free-text question with no structured source but safe to draft (e.g. "why this role"). → LLM draft → **user approval required** (FR-18) before it can count as satisfied.
- **unanswerable-safely** — concretely (FR-19): (a) maps to no profile field **and** is not safe to free-text — demographic, sponsorship status with no profile value, salary expectation with no profile value; or (b) requires a document or assessment v0 cannot supply. → forces **blocked**.
- **Decision rule:** if every required question is satisfied-by-profile or approved-free-text → **submit**. If any is unanswerable-safely → **blocked** (`blocked_reason` names the question class). If the only gap is unapproved free-text → **needs-approval** (pending). The classification, decision, and POST happen strictly in that order; the worker **fails closed** (block) on any unclassifiable required question rather than POSTing.

**Greenhouse submit (binding, `00` §3; recipe from `10`).** `POST https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs/{id}`, `multipart/form-data` when attaching the resume (the v0 default), else `application/json`. **Auth: HTTP Basic, username = that board's Job Board API key (from `GREENHOUSE_BOARD_KEYS`), empty password.** Greenhouse does not validate required fields and returns 2xx regardless — the 2xx `id`/timestamp is the confirmation artifact (FR-22), and completeness is our job (above). A 2xx + our completeness pass ⇒ `state = submitted`, store `gh_response_id` + `submitted_at`.

**Retry/backoff/limiter (FR-20/20b).** BullMQ job options: `attempts: 3`, exponential backoff for network + 5xx. HTTP **429** handled explicitly: read `Retry-After`, back off provider-respectingly, **re-queue** (does not consume a "hard failure" — keep 429 distinct from the 3-attempt 5xx budget). A **global rate limiter** (shared with the ingestion cron, `13`/FR-20b) throttles all Greenhouse calls to avoid an IP block mid-beta. **No CAPTCHA handling** — if an authorized board starts requiring CAPTCHA on submit, drop it from the whitelist (`submit_authorized = false`); never attempt to solve it (L-2).

**State machine (`applications.state`, `00` §4).** `queued → {submitted | blocked | skipped_closed | failed}`; an internal `needs-approval` (pending free-text) holds within `queued` until approved or expired. `attempts` increments per HTTP attempt. `blocked_reason` set only for `blocked`. `gh_response_id` + `submitted_at` set only for `submitted`. Terminal states are immutable (FR-7a).

**Events (`00` §6, every row tagged with `arm`).** `freetext_approved` (on user approval), then exactly one terminal: `application_submitted` | `application_blocked` | `application_skipped_closed` | `application_failed`. These feed the `18` dashboard (right-swipe→submitted, blocked-rate, engine reliability) and the `16` digest reads `submitted` rows.

**Idempotency & invariants (`00` §4).** Honor both load-bearing invariants: `applications UNIQUE(user_id, dedupe_key)` (never double-apply to a logical role) and `companies.submit_authorized = true` as a hard precondition to POST. Queue-level dedupe via deterministic jobId is defense-in-depth, not the source of truth.

**Security (global rules).** Board keys only from env, redacted in all logs; resume goes to the LLM over a no-training-data path (`00` §2, L-4); no PII or key in `events.props_json`; typed errors, no swallowed catches; user-facing blocked/closed/failed messages never leak internals.

**Env (`00` §7, already declared).** `GREENHOUSE_BOARD_KEYS` (board_token → api_key map), `REDIS_URL`, `DATABASE_URL`, `ANTHROPIC_API_KEY`, `S3_*` (resume fetch). No new vars introduced by this spec.

**Code location (`00` §2 repo layout).** Worker under `/server/src/workers/apply.ts`; Greenhouse client + recipe + completeness validator under `/server/src/services/greenhouse/`; shared `Application`/`Profile`/`EventName` types from `@swipr/shared`. Does **not** reuse `10`'s throwaway `/server/scripts/spike/greenhouse-submit.ts`.
