# 00 — Architecture & Shared Contract (Swipr v0)

> **This is not a feature spec.** It is the shared technical contract that every feature spec (`10`–`19`) depends on. Read this first. If you change anything here, every downstream spec must be reconciled — open a discussion before editing the data model, the shared types, the event taxonomy, or the env contract.

**Status:** v0 (validation build)
**Derived from:** vault PRD `swipe-to-apply-jobs-v0-prd.md` §7, §3, §8 and `…-overcoming-limitations.md`.
**Product in one line:** A web app where a user uploads a resume, swipes through matched real Greenhouse-hosted jobs, and has applications genuinely submitted on swipe-right — built solely to test the **week-4 retention** hypothesis as cheaply and as legally cleanly as possible.

---

## 1. The one thing v0 must prove

> Early-career job seekers will keep using a swipe-to-apply app for ≥4 weeks, even before any callback arrives, because the time saved + the agency of swiping + the daily proof of progress is valued on its own.

Every spec exists to make this hypothesis measurable, or it is out of scope. The success metric that governs all design trade-offs is **W4 retention ≥ 25%**, measured **A/B** (auto-apply arm A vs manual-link control arm B). See §6.

---

## 2. Stack (locked for v0)

| Layer | Choice | Notes |
|-------|--------|-------|
| Web client | **Existing React 18 + Vite + TypeScript app** (`src/`) | Reuse `src/components/swipe/*`, `src/lib/*`. The landing page becomes the marketing shell + authenticated app entry. No React Native in v0. |
| Backend API | **Node 20 + Fastify + TypeScript** | One REST/JSON service. Shares types with the client. |
| Database | **Postgres 16** | Source of truth. Migrations checked into repo. |
| Object storage | **S3-compatible** | Original resume files. Encrypted at rest. |
| Queue | **Redis + BullMQ** | Decouples swipe (instant) from submission (async). |
| LLM | **Claude API** (`claude-opus-4-8` / `claude-haiku-4-5` for cheap calls) | Resume parsing + required free-text drafting. No-training data path (L-4). |
| Embeddings | A text-embedding model | Match scoring only; deliberately simple. |
| Email | **Postmark or Resend** | EOD digest (outbound) + inbound parse webhook (confirmation capture). |
| Auth | **Magic link** (passwordless) + optional Google OAuth | See spec `11`. |

**Rationale:** one TypeScript codebase shares types end-to-end; Greenhouse-only means **no headless-browser / CAPTCHA infra in v0**; BullMQ keeps swipes instant while submission happens off the request path.

### Repo layout (monorepo, pnpm workspaces)

```
/                      existing Vite web app (client) — keep as-is, extend
  src/                 React client (swipe UI lives here already)
/server                Fastify API + workers (new)
  src/routes/          HTTP endpoints
  src/workers/         BullMQ workers (apply, ingestion-cron, digest-cron)
  src/services/        resume-parse, matching, email, greenhouse
  migrations/          Postgres migrations (source of truth for §4)
/packages/shared       @swipr/shared — TS types + zod schemas (§5), imported by client AND server
/specs                 these documents
```

Agents implementing a feature add code under `/server/src/...` and (where UI is involved) `/src/...`, and add migrations under `/server/migrations`. **All cross-cutting shapes live in `/packages/shared` — never redefine a shared type locally.**

---

## 3. The Greenhouse facts every spec must assume (researched, June 2026)

These resolve ambiguity in the PRD and are binding for specs `10`, `13`, `15`, `16`.

- **Ingestion (read) — public, no auth, not rate-limited:**
  `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true` (list with full content),
  `GET …/jobs/{id}?questions=true` (single job + application questions).
  Responses are cached by Greenhouse. *Still* implement a polite global limiter + conditional fetch to be a good citizen and survive any future change (FR-20b).
- **Submission (write) — requires the board's API key:**
  `POST https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs/{id}` — `multipart/form-data` (for resume upload) or `application/json`.
  **Auth: HTTP Basic, username = that board's Job Board API key, no password.**
  ⇒ A third party can only submit to a board it holds a key for. This **is** the `companies.submit_authorized` gate (L-1). `submit_authorized = true` ⟺ we have a working key for that board.
- **Greenhouse does NOT validate required fields server-side.** A 2xx is returned even if required fields are missing. ⇒ **We must validate completeness ourselves before POST**; this is the source of the *blocked* state, not a server rejection. The 2xx response + its id/timestamp is our confirmation artifact (FR-22), but completeness is our responsibility.

---

## 4. Core data model (Postgres) — the contract

Verbatim from PRD §7.3, annotated. Migrations are the source of truth; this is the agreed shape. **Do not add columns another spec depends on without updating this file.**

```sql
users(id, email, created_at, locale, eod_cutoff_local, timezone, arm, status,
      unsubscribed_at, nudge_pref)
  -- arm: 'A' = auto-apply | 'B' = manual-link control. Assigned ONCE at profile_confirmed
  --   (see §8.1) — before any swipe, so behavior never diverges under a null arm. Immutable after set.
  -- unsubscribed_at: CAN-SPAM digest suppression (FR-27/L-6). nudge_pref: FR-26 A/B nudge preference.

profiles(id, user_id, version, structured_json, resume_file_key, work_auth,
         consent_version, consent_at, created_at, is_active)
  -- versioned: new upload/edit = APPEND a new row. structured_json is the form-fill source of truth.
  -- is_active: exactly one active version per user — partial unique index
  --   `UNIQUE(user_id) WHERE is_active`. Editing flips the old row's is_active→false, inserts the new active row.
  -- work_auth is mirrored in structured_json; on read the top-level column is authoritative for knockout filters (L-5).

companies(id, greenhouse_board_token, name, submit_authorized)
  -- submit_authorized gates the apply engine to L-1-cleared boards (we hold the key).
  -- The apply worker re-reads this at POST time (not enqueue time) so a lapse halts submission.

postings(id, company_id, gh_job_id, dedupe_key, title, location, remote, salary,
         required_questions_json, url, first_seen_at, closed_at)
  -- dedupe_key = company + normalized_title + location
  -- required_questions_json: array of { question_id, label, type, required, options? }.
  --   question_id is a STABLE id per question (hash of board_token+gh_job_id+field name) — used by
  --   freetext_approved events and blocked-reason mapping. Owned here, produced by 13, consumed by 15/18.

digest_sends(user_id, local_day, send_id, state, created_at,
             UNIQUE(user_id, local_day))               -- EOD digest idempotency (FR-25)
  -- state ∈ pending | sent | suppressed. One row per user-day guarantees exactly-one digest; a
  --   suppressed zero-activity day still writes a row so it is not re-evaluated each hourly tick.

matches(id, user_id, posting_id, score, surfaced_at)

swipes(id, user_id, posting_id, direction, created_at,
       UNIQUE(user_id, posting_id))                 -- no double-swipe

applications(id, user_id, posting_id, profile_version, state, gh_response_id,
             attempts, blocked_reason, submitted_at, created_at,
             UNIQUE(user_id, dedupe_key))            -- duplicate-application guard (FR-11a)
  -- state ∈ queued | submitted | blocked | skipped_closed | failed

responses(id, application_id, kind, detected_at, source)
  -- kind ∈ confirmation | rejection | interview

swipe_ledger(user_id, remaining, last_refill_at)     -- cap state

events(id, user_id, name, props_json, created_at, arm, dedupe_key,
       UNIQUE(dedupe_key))                            -- analytics (§6)
  -- arm denormalized onto every row (null for pre-arm events) so cohorting needs no join.
  -- dedupe_key makes ingest idempotent under at-least-once delivery (see §6 / §8.1).
```

**Two load-bearing invariants** (any spec touching `applications` must honor both):
1. `applications UNIQUE(user_id, dedupe_key)` — a user never applies twice to the same logical role.
2. `companies.submit_authorized = true` is a **hard precondition** for the apply worker to POST.

---

## 5. Shared types & API conventions

- `@swipr/shared` exports TS types + **zod** schemas for: `Profile` (the `structured_json` shape), `Posting`, `FeedCard`, `Application`, `SwipeRequest`, `EventName`. These supersede the mock `src/lib/jobs.ts:Job` (which becomes a client-only view model mapped from `FeedCard`).
- **API style:** REST/JSON, `/api/v1/*`. Auth via httpOnly secure SameSite cookie session (set after magic-link verification). Standard HTTP status codes. Validation with the shared zod schemas at every boundary (client + server).
- **`structured_json` (Profile) canonical fields** (FR-5): `name, email, phone, location, work_auth, education[], experience[] (bullets), skills[], links[]`. This is the single object the apply worker maps to a Greenhouse payload — its shape is owned here, consumed by specs `12` and `15`. The Greenhouse payload's contact email is **always** sourced from `structured_json.email`, never the capture alias (FR-23).
- **`FeedCard` canonical fields** (owned here, produced by `13`, rendered by `14`): `posting_id, company, title, location, remote, salary?, url, why_fit (≤140 chars), score, is_stretch`. **The field is `why_fit` — not `why`.** The client view model in `src/lib/jobs.ts` maps from this; do not rename per-spec.
- **`question_id`:** every entry in `postings.required_questions_json` has a stable `question_id` (see §4). All cross-spec references to "a required question" use it (e.g. `freetext_approved.props.question_id`, `applications.blocked_reason`).
- **User-day boundary (single definition):** a submission/swipe belongs to the user's **local calendar day**, computed from `users.timezone`. `eod_cutoff_local` only controls *when the digest is sent*, never *which day* an item counts toward. Specs `16` (digest counts) and `17` (history counts) both use this rule so the email and the in-app tab never disagree.
- **Errors:** explicit, typed, no swallowed catches. User-facing messages never leak internals (global rule).

---

## 6. Analytics contract (event taxonomy + targets)

Every spec emits `events` rows; **every event carries the user's A/B `arm`** so retention can be attributed to automation. Canonical names (PRD §8) — do not invent variants:

```
install, sign_in, resume_uploaded, profile_confirmed, first_swipe,
swipe_right, swipe_left, cap_hit, empty_feed, freetext_approved,
application_submitted, application_blocked, application_skipped_closed,
application_failed, digest_sent, digest_opened, response_detected,
app_open, week_n_active
```

**Success metrics (the only reason these events exist):**

| Metric | Definition | Target |
|--------|-----------|--------|
| **W4 retention (north star)** | activated users active in week 4 | **≥ 25%, arm A > arm B** |
| Activation | installs that upload resume + ≥5 swipes | ≥ 50% |
| Right-swipe → submitted | confirmed / **right-swipes** (blocked+failed count against) | ≥ 80% |
| Blocked rate | blocked / right-swipes (first-class, never masked) | ≤ 15% |
| Engine reliability | confirmed / **attempted** | ≥ 95% |
| Digest open rate | digest opens | ≥ 40% |
| Callback signal | users with ≥1 detected response by W4 | tracked, not targeted |

**Falsifiability (governs spec `18`):** activated users are randomly split into **arm A** (auto-apply on swipe-right) and **arm B** (swipe-right opens the real application link for manual submit, no automation). If A's W4 retention does not beat B's, automation is not the driver. Recruit **≥300 activated users/arm**, or run as a qualitative study — decide before launch, don't over-claim from a small cohort.

---

## 7. Environment & secrets contract

No secret is ever hardcoded (global rule). Each implementer documents new vars here. Baseline:

```
DATABASE_URL, REDIS_URL, S3_ENDPOINT/S3_BUCKET/S3_KEY/S3_SECRET,
ANTHROPIC_API_KEY, EMBEDDINGS_API_KEY,
EMAIL_PROVIDER_KEY, EMAIL_INBOUND_WEBHOOK_SECRET, APP_ALIAS_DOMAIN (apply.ourapp.com),
SESSION_SECRET, MAGIC_LINK_SIGNING_KEY, GOOGLE_OAUTH_CLIENT_ID/SECRET,
GREENHOUSE_BOARD_KEYS (map board_token -> api key for submit_authorized boards),
APP_BASE_URL
```

Resumes encrypted at rest; LLM calls use a no-training data path; PII access scoped (L-4).

---

## 8. Dependency graph (implementation order)

```
                 00 (this contract)
                       │
        ┌──────────────┼─────────────── Wave 1 (parallel, after 00) ───────────────┐
        │      11 auth   12 resume   13 ingest+match   14 swipe+cap   17 history    │
        │                            18 analytics-lib   19 legal/consent            │
        └──────────────┬──────────────────────────────────────────────────────────┘
                       │
   10 greenhouse-spike (Wave 0 hard gate, front-loaded — can invalidate 15)
                       │
        ┌──────────────┴─── Wave 2 (after 10 + 11 + 12) ───┐
        │            15 apply-engine        16 digest        │
        └───────────────────────────────────────────────────┘
```

- **`10` (Phase 0 spike) is a hard gate**, run first in parallel with foundation work: if a real submission to an authorized board cannot be proven, the apply architecture (`15`) is invalid and v0 must pivot the channel (PRD Risk 1). Do **not** build `15` until `10` succeeds.
- **`19` (legal/consent) is cross-cutting**: its consent gate blocks first-submission in `15`; its PII/deletion rules constrain `11`, `12`, `16`.

## 8.1 Cross-spec ownership rules (binding — resolves review collisions)

These pin single ownership where two specs could otherwise both claim a responsibility. They override any conflicting wording in a feature spec.

- **The swipe endpoint (`POST /api/v1/swipes`) is owned entirely by `14`.** In one Postgres transaction it: refills + checks the cap, decrements `swipe_ledger` (lazily creating the row with `remaining=5` on first swipe), inserts the `swipes` row, and emits the swipe events. `15` owns **only** the apply queue + worker. For arm A, `14`'s handler hands off to `15`'s enqueue **after commit** via a **transactional outbox** (write an intent row in the same txn; a relay enqueues to BullMQ with a deterministic `jobId = apply:{user_id}:{posting_id}`) — never enqueue to Redis inside the Postgres txn.
- **Arm branch lives in `14`'s swipe handler** (it owns the route): arm A → enqueue apply; arm B → return the real application `url` for manual submit (no enqueue). `15` runs for arm A only.
- **Apply-gating checks live in the worker (`15`), not the swipe endpoint:** duplicate logical role (`UNIQUE(user_id, dedupe_key)`), posting-still-open re-check, `submit_authorized`, and **consent present**. A missing-consent or unauthorized-board case is recorded as `applications.state='blocked'` (first-class, visible) — it is **not** a silent swipe-time reject. The swipe always records intent (needed for arm B + honest analytics).
- **Arm assignment is owned by `18` and happens at `profile_confirmed`** (once per user, `WHERE arm IS NULL`, immutable thereafter, enforced by a DB guard). Because this precedes the first swipe, there is no null-arm swipe-right window. Activation (the *metric*) remains resume + ≥5 total swipes (right or left); arm *assignment* is just pinned to the earlier, unambiguous `profile_confirmed` moment.
- **Consent three-way split:** `19` owns the consent **text + version** (`CONSENT_VERSION`) and `assertConsentCurrent`; `11` owns **when** consent is captured (onboarding gate); `12` **persists** the handed `consent_version`/`consent_at` onto the profile row and carries the prior value forward verbatim on a benign new version. **Truthfulness re-affirmation:** any new `profiles` version created from a *new resume/profile content* re-prompts the truthfulness affirmation (L-5); a pure metadata edit may carry forward. Revocation uses a dedicated `profiles.consent_revoked_at` (not a sentinel string).
- **Shared rate limiter** (FR-20b) is a single Redis token-bucket **service owned at the infra layer here**, consumed by both the ingestion cron (`13`) and the apply worker (`15`). Neither spec implements its own.
- **CAN-SPAM** (FR-27/L-6): `19` owns the footer constants + policy; `16` renders them into every send and holds the render-time assertion.
- **Per-emitter event dedupe keys** (for `18`'s at-least-once `track()`): callers pass the key. Canonical keys: `swipe_right:{user_id}:{posting_id}`, `swipe_left:{user_id}:{posting_id}`, `application_*:{application_id}`, `digest_sent:{user_id}:{local_day}`, `digest_opened:{user_id}:{local_day}`, `response_detected:{application_id}:{kind}`, `app_open:{user_id}:{local_day}`. `digest_sent` carries `{ digest_date, applied_count, variant: 'digest'|'nudge' }` (`applied_count` may be 0 for a nudge). `week_n_active` is a **query-time derivation**, never written via `track()`.

---

## 9. Out of scope for v0 (deferred — PRD §12)

Multi-ATS Tier B/C (Lever/Workday/aggregators), in-session browser agents, CAPTCHA handling, payments/membership (paywall is a stub), Projects Pool, AI cover letters / tailored resumes, employer side, native mobile. Recorded so no spec silently pulls them in.
