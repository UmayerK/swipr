# Feature: Job Ingestion & Matching (Greenhouse → deduplicated daily feed)

> **Metadata**
> - **PRD mapping:** FR-8, FR-9, FR-10, FR-11, FR-11a, FR-11b, FR-20b; PRD §7.6 (matching), §7.2/§7.4 (components).
> - **Depends on:** `00-architecture.md` — §3 (Greenhouse facts), §4 (`companies` / `postings` / `matches` / `swipes` tables), §5 (`FeedCard`, `Posting`, `Profile` shapes; API conventions), §6 (event taxonomy: `empty_feed`).
> - **Wave:** Wave 1 (parallel, after `00`). Does **not** depend on `10` (apply-engine spike) — ingestion (read) is public and unauthenticated per `00` §3; only the apply engine (`15`) is gated by `10`.
> - **Consumers:** spec `14` (swipe deck renders `FeedCard`), spec `15` (apply engine re-checks `closed_at` per FR-20a), spec `16` (digest reads `applications`).

---

## Problem

The retention hypothesis (`00` §1) can only be tested if the user always has a stream of *plausibly relevant, real, currently-open* jobs to swipe each day. We therefore need to: (1) pull live postings from a curated set of Greenhouse company boards, (2) normalize them into the shared `postings` shape and detect when roles close, (3) score them against each user's profile cheaply enough to run at scale, and (4) serve a deduplicated, freshest-and-best-first feed that never re-shows a role the user already acted on. A feed that runs dry, double-shows a role, or surfaces stale/closed roles directly corrupts the W4-retention read — so dedupe, the empty-feed state, and closed-role detection are first-class, not polish.

This spec owns the **read/match/serve** half of the product. It does **not** submit applications (that is `15`).

---

## Scope

### In scope
- **Ingestion cron (FR-8):** poll a manually whitelisted set of 50–200 Greenhouse boards (`companies.greenhouse_board_token`) on a schedule, consuming the shared Redis token-bucket limiter service (owned per `00` §8.1, shared with the apply worker `15`) + conditional fetch + 429 backoff (FR-20b).
- **Normalization (FR-9):** map each Greenhouse job into a `postings` row (title, company, location, remote, board token, `gh_job_id`, `required_questions_json`, `url`, `first_seen_at`, `closed_at`); compute the stable `dedupe_key`; detect roles that disappeared on re-ingest and set `closed_at`.
- **Embeddings precompute:** embed `posting.title + company` at ingest; embed `profile.skills + recent titles` at profile confirm/update; cache both.
- **Matching (FR-10, §7.6):** cosine similarity gated by hard filters (location/remote, role-keyword include-list); write `matches` rows.
- **Feed API (FR-11, FR-11a):** `GET /api/v1/feed` — deduplicated by `dedupe_key`, freshest+best first, excluding swiped/applied logical roles; returns `FeedCard[]`.
- **`FeedCard` payload** including the one-line "why this fits you" (cheap, generated here).
- **Empty-feed / stretch state (FR-11b):** honest zero-matches response, optional consented filter-broadening, optional flagged stretch roles; emit `empty_feed`.

### Out of scope
- Application submission, payload mapping, free-text drafting, blocked/closed handling at submit time — owned by `15` (this spec only *flags* closed roles in the feed; the apply worker re-checks live).
- Resume parsing / profile structure — owned by `12`; this spec **consumes** the `Profile` `structured_json` (`00` §5) read-only.
- The swipe UI, gestures, and cap — owned by `14`; this spec only produces the `FeedCard[]` it renders and reads `swipes` to exclude.
- Assembling the whitelist's *authorization* (`submit_authorized`, the board API keys) — that is `10`/`15`. Ingestion reads public boards regardless of `submit_authorized`.
- Non-Greenhouse ATS sources (`00` §9).

---

## UX Notes

The feed is consumed by the swipe deck (spec `14`); this spec defines the **payload and the non-card states**, not the gesture layer.

**`FeedCard` payload** (shape owned in `@swipr/shared` per `00` §5; fields this spec must populate):
- `posting_id`
- `company` — display name
- `title`
- `location` — human string (e.g. "Remote (US)", "New York, NY")
- `remote` — boolean flag (drives a badge)
- `salary` — string if Greenhouse exposed it, else `null` (card hides the row when null)
- `url` — canonical posting URL (used by arm B "open real link" and the "View posting" affordance)
- `why_fit` — a single ≤140-char line, e.g. *"Matches your React + Node skills and recent 'Frontend Engineer' title."*
- `score` — numeric relevance (for client ordering / debugging; not necessarily shown)
- `is_stretch` — boolean; when `true` the card shows a subtle "Stretch role" badge (FR-11b option b)

**`why_fit` generation (keep cheap):** default to a **deterministic template** built from the matched signals (overlapping skill terms + the role-keyword that passed the filter) — no LLM call, no cost, no latency. Optionally, a single batched `claude-haiku-4-5` call may rewrite the lines for fluency; this is a feature-flagged enhancement bounded to **≤1 batched LLM call per feed request, behind a hard timeout, and feature-flaggable off** — with the deterministic template as the fallback otherwise. It must degrade gracefully to the template on any error/timeout (and when the flag is off). `why_fit` is never blank.

**Feed states:**
1. **Populated** — `FeedCard[]` ordered best-match then freshest.
2. **Empty / no new matches (FR-11b)** — explicit, honest: *"No new matches today — check back tomorrow."* The response surfaces two optional, **user-initiated** recovery actions, never silent:
   - (a) **Broaden filters** — requires explicit consent; relaxes/removes the role-keyword include-list and/or remote constraint, then re-queries.
   - (b) **Show stretch roles** — surfaces lower-score roles that pass hard filters but fall below the normal score threshold, each returned with `is_stretch: true`.
   - The empty state emits the `empty_feed` event (tagged with `arm`, `00` §6).
3. **Stretch-only** — when only sub-threshold roles exist, the feed may be served entirely as stretch cards (all `is_stretch: true`) so the user can still swipe; still emits `empty_feed` because no *normal* match existed, but tagged with the prop `{ stretch_fallback: true }` so `18` can **exclude** the stretch-fallback case from the "feed ran dry" retention metric (the user still had cards to swipe). A genuinely empty feed (state 2) emits `empty_feed` without `stretch_fallback` (or `{ stretch_fallback: false }`).

---

## Acceptance Criteria

- [ ] The ingestion cron fetches `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true` for every `companies` row with a non-null `greenhouse_board_token`, on its schedule, with no API key/auth header.
- [ ] Application questions are fetched via `GET …/jobs/{id}?questions=true` and stored in `postings.required_questions_json`, with each entry assigned a stable `question_id` produced here per `00` §4 (hash of `board_token + gh_job_id + field name`), consumed by `15`/`18`.
- [ ] All Greenhouse calls pass through the **shared Redis token-bucket limiter service** (owned at the infra layer per `00` §8.1, shared with the apply worker `15`; not implemented by this spec); on HTTP `429` the cron applies provider-respecting (Retry-After-aware) exponential backoff and re-attempts rather than failing the run (FR-20b).
- [ ] Each fetch sends conditional-request headers (`If-None-Match` / `If-Modified-Since`) when a prior `ETag`/`Last-Modified` is known, and a `304` is treated as "unchanged," skipping re-normalization.
- [ ] Each ingested job produces/updates exactly one `postings` row with: `title`, `company_id`, `location`, `remote`, `greenhouse_board_token` (via `company_id`), `gh_job_id`, `required_questions_json`, `url`, `first_seen_at` (set once, on first sight), `closed_at`.
- [ ] `dedupe_key` is computed as `company + normalized_title + location` (lowercased, whitespace-collapsed, punctuation-stripped title) and is identical for the same logical role re-ingested under a new `gh_job_id`.
- [ ] A role present in a previous ingest but **absent** from the current board response (or returning `404` on single-job fetch) has its `postings.closed_at` set to the ingest timestamp; a previously-closed role that reappears is **re-opened** (`closed_at` cleared).
- [ ] Posting embeddings (`title + company`) are computed at ingest and cached; profile embeddings (`skills + recent titles`) are computed/refreshed when a profile version is confirmed (`12`), not per feed request.
- [ ] Match score = cosine similarity of profile-embedding vs posting-embedding, computed **only** for postings that pass the hard filters (location/remote match AND ≥1 role-keyword include-list hit); postings failing a hard filter are excluded entirely (score not computed).
- [ ] `GET /api/v1/feed` returns `FeedCard[]` ordered by `score` desc, then `first_seen_at` desc (freshest+best first), for the authenticated user.
- [ ] The feed **excludes** any posting whose `dedupe_key` matches a posting the user has a `swipes` row for (either direction) **or** an `applications` row for — i.e. a logically-equivalent role the user applied-to OR skipped never reappears (FR-11a). *Testable: a posting whose `dedupe_key` equals a previously-left-swiped role for the user is absent from the feed.*
- [ ] The feed excludes postings with `closed_at IS NOT NULL`.
- [ ] When two distinct `gh_job_id`s share a `dedupe_key` and are both open, the feed shows the role **once** (the freshest), never twice.
- [ ] Each served `FeedCard` has a non-empty `why_fit` ≤140 chars referencing at least one real matched signal (overlapping skill or the passing role-keyword).
- [ ] When zero postings clear the hard filters + score threshold, the feed returns the **empty state** payload and emits one `empty_feed` event tagged with the user's `arm`.
- [ ] Broaden-filters is applied only on an explicit consented request param (e.g. `?broaden=true`) and re-queries with relaxed filters; without it the empty state is returned unchanged.
- [ ] Stretch roles, when returned, carry `is_stretch: true` and are ranked below all normal matches.
- [ ] `matches` rows are written/updated with `score` and `surfaced_at` when a posting is served to a user.
- [ ] If the embeddings service is unavailable, the feed falls back to **filter-only ranking** (hard filters + recency) and still returns cards (degraded, never a 5xx to the client).

---

## Edge Cases

- **Board returns 0 jobs:** valid empty board — no rows created/closed for it; not an error. Existing open postings for that board (if the board legitimately emptied) are closed per the absent-role rule.
- **Board returns 404 / board token retired:** log + skip that board for the run; do **not** mass-close its postings on a single 404 (could be transient). Only close individual postings absent across a *successful* board fetch. Flag the board for manual whitelist review after repeated 404s.
- **Malformed / partial job JSON:** skip the individual job, record a normalization error metric, continue the board; never abort the whole run on one bad record. A missing `location` defaults to `"Unspecified"` (still produces a stable `dedupe_key`); a missing `title` → skip the record (no key possible).
- **Same role on two boards (cross-company collision):** `dedupe_key` includes `company`, so identical titles at *different* companies are distinct keys and both shown — correct, not a collision. Only same-company same-title same-location collapses.
- **Duplicate `dedupe_key` within one company** (e.g. two open reqs for the same role/location): collapse to one feed card (freshest `gh_job_id`); the apply engine's `UNIQUE(user_id, dedupe_key)` (`00` §4) guarantees no double-apply downstream.
- **Role closes between ingest and feed render:** feed only filters on `closed_at` as known at query time; a role closing *after* render is the apply engine's responsibility — `15` re-checks live and marks `skipped_closed` (FR-20a). This spec must not falsely guarantee openness at swipe time.
- **User whose filters match nothing:** returns the empty state with broaden/stretch options (FR-11b); never a silent blank or an error.
- **Embedding service down:** fall back to filter-only ranking (recency order); `why_fit` falls back to the keyword template; feed still serves.
- **Profile has no skills / no recent titles** (sparse parse from `12`): hard filters still apply (role-keyword/location); scoring without a usable profile embedding degrades to filter-only + recency for that user.
- **Re-ingest churns `closed_at` (flapping role):** only set `closed_at` on confirmed absence from a *successful* fetch; clear it on reappearance — so a flaky board does not permanently kill a role.
- **Whitelist scaled to 200 boards:** the global limiter must keep total request rate polite; the run is allowed to take time (cron, not request-path). Conditional fetch (`304`) keeps repeat runs cheap.

---

## Technical Notes

**Ingestion (`/server/src/workers/ingestion-cron.ts`, `/server/src/services/greenhouse.ts`):**
- Source endpoints are public/unauthenticated/cached (`00` §3): list = `GET /v1/boards/{board_token}/jobs?content=true`; questions = `GET /v1/boards/{board_token}/jobs/{id}?questions=true`. No API key on the read path (the submit key is `15`-only).
- **Politeness layer (FR-20b):** this spec does **not** implement its own limiter — it **consumes the shared Redis token-bucket limiter service (owned at the infra layer per `00` §8.1), shared with the apply worker (`15`)**, which caps global Greenhouse RPS across worker instances. 429 → honor `Retry-After`, exponential backoff, re-enqueue, never count as a hard failure. Persist `ETag`/`Last-Modified` per board for conditional fetch; `304` skips work.
- Schedule: a BullMQ repeatable job (or cron) on a cadence that fully refreshes the whitelist comfortably within a day (e.g. every few hours). New env: none required beyond `00` baseline for the read path. New schedule var (document if added): `INGESTION_CRON_SCHEDULE`.

**Normalization (FR-9):**
- `dedupe_key = normalize(company.name) + '|' + normalize(title) + '|' + normalize(location)`, where `normalize` lowercases, strips punctuation, and collapses whitespace. Deterministic and stable across `gh_job_id` changes (FR-11a).
- `remote` derived from Greenhouse `location.name` / metadata heuristics (e.g. contains "remote"). `salary` populated only if exposed.
- **`question_id` production (consumed by `15`/`18`):** when normalizing the `?questions=true` response into `postings.required_questions_json`, this spec **produces** the stable `question_id` for each question, computed per `00` §4 as a hash of `board_token + gh_job_id + field name`. It is owned in `postings` (`00` §4) but **produced here**, then consumed downstream by `15` (blocked-reason mapping) and `18` (`freetext_approved.props.question_id`). The id must be stable across re-ingests of the same question.
- Closed-role detection: diff current ingest's `gh_job_id` set per board against the last known open set for that board; absent ⇒ `closed_at = now()`; reappeared ⇒ `closed_at = NULL`. Only on a **successful** board fetch (guards the 404 edge case).

**Matching (PRD §7.6, FR-10):**
- Precompute embeddings (`EMBEDDINGS_API_KEY`, `00` §7): posting (`title + company`) at ingest; profile (`skills + recent titles`) at profile confirm. Store vectors (pgvector or a vectors table) keyed to `posting_id` / `profile.version`.
- Score = cosine similarity, **gated** by hard filters first (cheap filter SQL before vector math). Role-keyword include-list and location/remote come from the user's profile filters (set in `12`/onboarding). A configurable `MATCH_SCORE_THRESHOLD` separates "normal" from "stretch."
- Deliberately simple — "plausible, not great" (PRD §7.6); relevance polish is post-v0.

**Feed API (`/server/src/routes/feed.ts`, FR-11/11a/11b):**
- `GET /api/v1/feed` (session cookie auth, `00` §5). Query: exclude `dedupe_key`s present in this user's `swipes` ∪ `applications`; exclude `closed_at IS NOT NULL`; collapse remaining by `dedupe_key` (freshest); rank by `score` desc, `first_seen_at` desc; cap page size. Write/upsert `matches(score, surfaced_at)` for served rows.
- **Dedupe-exclude mechanism (load-bearing FR-11a guarantee):** the exclusion is resolved on `dedupe_key`, **not** `posting_id`. Concretely, exclude candidate postings whose `dedupe_key` appears in `swipes JOIN postings USING (dedupe_key)` for this user (either swipe direction), and likewise in `applications JOIN postings USING (dedupe_key)`. A `posting_id`-only exclusion is insufficient: a left-swiped role re-ingested under a different `gh_job_id` but the same `dedupe_key` would resurface — which FR-11a forbids. The join via `dedupe_key` is what guarantees a logically-equivalent already-swiped/applied role never reappears.
- Returns `FeedCard[]` validated against the shared zod schema; never leaks internal fields/errors (`00` §5, global rule).
- Empty path: if the ranked set is empty, return the empty-state payload and emit `empty_feed` (`00` §6, with `arm`). `?broaden=true` (consented) relaxes filters and re-queries; stretch fallback returns sub-threshold cards flagged `is_stretch`. When the response is served as stretch-only fallback, the `empty_feed` event carries `{ stretch_fallback: true }` so `18` can exclude it from the "feed ran dry" retention metric; a genuinely empty feed omits it (or sets `false`).
- **Degradation:** embeddings outage ⇒ filter-only + recency ranking, still 200. All errors typed/explicit, no swallowed catches.

**Data model:** uses `companies`, `postings`, `matches`, `swipes`, `applications` exactly as defined in `00` §4 — no new columns added here. If a vector store column/table is needed it is additive and must be reconciled in `00` before merge.
