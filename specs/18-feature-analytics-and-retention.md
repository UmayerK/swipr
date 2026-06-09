# Feature: Analytics, A/B Arm Assignment & Retention Dashboard

> **Metadata**
> - **PRD mapping:** §3 (falsifiability + sample size), §8 (analytics & instrumentation); success metrics table §3; data model §7.3 (`events`, `users.arm`). Architecture mapping: `00` §1 (hypothesis), §6 (FULL event taxonomy + metric targets + A/B framing), §4 (`users.arm`, `events`).
> - **Depends on:** `00-architecture.md` (shared contract: §4 `users(arm)` + `events(user_id, name, props_json, created_at)`, §6 the canonical event list + metric targets, §1 the hypothesis). **This spec is depended on by EVERY other feature spec** (`11`,`12`,`13`,`14`,`15`,`16`,`17`,`19`): they all import and call this spec's events library to emit. Specs `14`/`15` additionally **read** `users.arm` (assigned here) to branch swipe-right behavior. No upstream feature dependency — it ships first so everything else can emit.
> - **Wave:** **Wave 1 — ship FIRST.** The events library is a hard prerequisite for instrumentation in every other Wave 1/Wave 2 spec; land the `track()` API + `events` migration + `users.arm` assignment before sibling specs begin emitting. The dashboard itself can land later in Wave 1 (it only reads accumulated rows), but the **write path and arm assignment must exist day one**.
> - **Status:** v0 (validation build). **This spec is the entire reason v0 exists** (`00` §1, §11 Risk 4/5) — if instrumentation or arm assignment is wrong, the hypothesis is unmeasurable and the build is wasted. It must be airtight.
> - **Surfaces:** Events library `/server/src/services/analytics` (consumed everywhere) + arm assignment `/server/src/services/arm` + `events` migration `/server/migrations` + internal dashboard `/server/src/routes/admin/dashboard` (or a thin internal-only client view). **Not** an end-user surface.

This spec owns three things that nothing else owns: (1) the **canonical events library** every other spec calls to write an `events` row, always tagged with the user's A/B `arm`; (2) the **A/B arm assignment logic** — the random A-vs-B split assigned at **`profile_confirmed`** (00 §8.1: once per user, `WHERE arm IS NULL`, before the first swipe so there is no null-arm swipe window), persisted to `users.arm`, immutable thereafter; (3) the **internal retention dashboard** that turns those rows into the activation funnel and the W1–W4 retention cohorts (split A vs B) that answer the v0 hypothesis — with a **sample-size sufficiency gate** so it never over-claims from an underpowered cohort. Note the activation **metric** is still resume + ≥5 swipes (00 §6); only arm *assignment* is pinned to the earlier `profile_confirmed` moment.

---

## Problem

v0 has exactly one job (`00` §1, PRD §1): prove or kill the hypothesis that *early-career job seekers keep using a swipe-to-apply app for ≥4 weeks even before a callback arrives, because the time saved + the agency of swiping + the daily proof of progress is valued on its own.* Every other spec exists only to make that measurable.

A bare retention number is not enough — it cannot tell us *why* users stayed (proof-of-application value vs. novelty vs. lingering hope). The PRD's review fix (§3) makes the hypothesis **falsifiable** by running an A/B test: arm **A** auto-applies on swipe-right; arm **B** is a control where swipe-right opens the real application link for manual submission (no automation). If A's W4 retention does not beat B's, automation is not the driver and the core value prop is unproven.

Three failure modes this spec must prevent:
1. **Unmeasurable retention.** If events are missing, mistagged, duplicated, or lost, the funnel and cohorts are wrong and the build is wasted. So instrumentation must be a single, shared, hard-to-misuse library — not ad-hoc inserts scattered across specs.
2. **Unattributable retention.** If an event row's `arm` is wrong or absent post-activation, retention cannot be attributed to automation. So **every** post-activation event must carry the correct, immutable arm.
3. **Over-claiming from a small cohort.** A 50–100 user beta cannot clear/kill a 25% bar with confidence (PRD §3, Risk 5). The dashboard must **refuse to render a W4 verdict** below the minimum sample and instead flag the cohort as underpowered.

The "burned new grad" (PRD §4) is the subject of the experiment; this spec is the instrument that reads the experiment.

---

## Scope

### In scope
- **`events` table + migration** (`00` §4): `events(id, user_id, name, props_json, created_at)`. Add a non-null `arm` representation inside `props_json` (and optionally a denormalized `arm` column for query speed) plus a **dedupe key** (see below). Index for cohort queries (`(name, created_at)`, `(user_id, name)`).
- **Events library — `track(...)`** (`/server/src/services/analytics`): the single API every other spec imports to write an event. It (a) validates the event `name` against the canonical `EventName` enum (`00` §5, §6), (b) validates required props per event, (c) resolves and stamps the user's current `arm` (or `null` pre-activation), (d) stamps a dedupe key for idempotency, (e) inserts the row. Misuse (unknown name, missing required prop) fails loudly in dev/test, never silently.
- **Canonical event list (`00` §6 — do not invent variants).** The `track()`-callable events are exactly the 18 written names: `install, sign_in, resume_uploaded, profile_confirmed, first_swipe, swipe_right, swipe_left, cap_hit, empty_feed, freetext_approved, application_submitted, application_blocked, application_skipped_closed, application_failed, digest_sent, digest_opened, response_detected, app_open` (daily). `week_n_active` is listed in 00 §6 as a metric name but is a **query-time derivation only — never written via `track()`** (00 §8.1), so it is **excluded from the `track()`-callable `EventName` set**. Required props per event are defined in **Technical Notes**.
- **A/B arm assignment** (this spec **owns** the logic): at **`profile_confirmed`** (00 §8.1), randomly assign the user 50/50 to `arm = 'A'` (auto-apply) or `arm = 'B'` (manual-link control), persist to `users.arm`, and **never change it again** (immutability invariant). Because `profile_confirmed` precedes the first swipe, **there is no null-arm swipe-right window** — the pre-activation null-arm question is resolved by 00 §8.1. Specs `14`/`15` read `users.arm` to branch behavior; this spec defines exactly **when** (at `profile_confirmed`) and **how** (atomic, race-safe) it is set. The activation *metric* (resume + ≥5 swipes, PRD §3/§6) is unchanged; assignment is just pinned to the earlier, unambiguous moment.
- **Internal retention dashboard** (not end-user): activation funnel; daily active / weekly active; **W1–W4 retention cohorts (north star), split arm A vs B**; right-swipe→submitted; blocked-rate by question type; engine reliability; digest open rate; callback signal. Each metric tile shows its **target** (`00` §6) and a **pass/at-risk/fail** state. A **sample-size sufficiency indicator** gates the W4 verdict.
- **Falsifiability + sample-size gate** (PRD §3): encode success = *arm A's W4 retention ≥25% AND > arm B's*; failure = *A churns by week 2–3 or does not separate from B*. Enforce the **min-sample gate** (≥300 activated users per arm for a directional read) on the dashboard; below it, render "underpowered — do not conclude," and surface the qualitative-study fallback (mandatory week-2 + week-4 exit interviews, quant treated as suggestive).
- **`week_n_active` computation** + the canonical definition of "active in week N" (used by the cohort grid).

### Out of scope
- **Emitting the events themselves** beyond `week_n_active`/`app_open` housekeeping — each feature spec emits its own events by calling `track()` at the right moment (e.g., `12` emits `resume_uploaded`, `14` emits the swipe events, `15` emits the application_* events, `16` emits the digest events). This spec defines the contract and required props; it does not own the call sites.
- **Branching swipe-right UX by arm** — that behavior lives in specs `14` (deck affordance) and `15` (auto-apply vs link-open). This spec only **assigns and persists** `arm` and asserts its immutability; it does not implement the divergent behavior.
- **Response/callback detection** — owned by spec `15`/`16` (inbound email parse → `responses`). This spec only **reads** `responses` (via the `response_detected` event) for the callback-signal tile.
- **Exit-interview tooling / scheduling** — the dashboard *flags* when interviews are mandatory (underpowered cohort), but recruiting and conducting interviews is an operational task, not software in v0.
- **Real-time streaming / external analytics vendors** (Amplitude, etc.). v0 writes to our own `events` table and queries Postgres. No third-party analytics SDK.
- **End-user-facing metrics** — the honesty-layer response-rate figure shown to users (FR-29) is owned by spec `17`; this dashboard is internal only.

---

## UX Notes

**Audience:** internal (founder/operator) only. Auth-gated to an admin role; never linked from the end-user app. No end-user PII beyond `user_id` is shown on aggregate tiles.

**Layout (one page, top → bottom):**

1. **Header / global gate banner.** Shows total activated users, split as `A: n / B: n`. If either arm `< 300`, a prominent banner: **"UNDERPOWERED (n < 300/arm) — do not conclude. Treat as qualitative; run week-2 + week-4 exit interviews."** This banner is the most important UI element on the page and is impossible to miss.

2. **Activation funnel** (vertical bar/step funnel): `install → sign_in → resume_uploaded → profile_confirmed → first_swipe → activated (≥5 swipes)`. Each step shows count + conversion % from the prior step. Activation rate (activated / installs) is tiled with its **≥50%** target.

3. **Active-users strip:** DAU and WAU sparkline (last 28 days), from `app_open` / `week_n_active`.

4. **Retention cohort grid (NORTH STAR).** Two side-by-side grids, **Arm A** and **Arm B**. Rows = activation-week cohorts; columns = `W1 W2 W3 W4`, each cell = % of that cohort active in that week. The **W4 column is the verdict column**. A summary row shows pooled `A W4%` vs `B W4%` with the **≥25% AND A>B** check — but **only if the sample gate passes**; otherwise every W4 cell renders greyed with an "underpowered" overlay and **no verdict number is shown**.

5. **Metric tiles** (each = current value, target, and pass / at-risk / fail color): Right-swipe→submitted (≥80%), Blocked rate (≤15%) **with a by-question-type breakdown table**, Engine reliability (≥95%), Digest open rate (≥40%), Callback signal (tracked, untargeted — shown without a pass/fail color, labeled "signal only").

6. **Sample-size sufficiency indicator** (repeated near the cohort grid): a progress bar per arm toward 300, e.g. `A: 142 / 300`, `B: 138 / 300`, with the read-validity state ("not yet valid for a quantitative W4 verdict").

**States:** loading (querying Postgres); empty (no activated users yet → funnel renders, cohort grid shows "no cohorts yet"); underpowered (default during most of the beta — banner + greyed verdict); valid (n ≥ 300/arm → verdict number renders). Error state for a failed query never shows stale numbers as if live (timestamp every tile with "as of <query time>").

---

## Acceptance Criteria

- [ ] A migration creates `events(id, user_id, name, props_json, created_at)` matching `00` §4, plus an idempotency **dedupe key** and indexes supporting cohort queries.
- [ ] A single exported `track(name, { userId, props, dedupeKey? })` function is the **only** sanctioned write path; calling it with a `name` not in the canonical `EventName` enum throws in dev/test (never silently inserts).
- [ ] `track()` rejects (in dev/test) when a required prop for that event is missing, per the per-event prop table in Technical Notes.
- [ ] Every `track()` call resolves the user's current `arm` and stamps it on the row. **Every event row for a user whose `users.arm` is set (i.e., post-activation) has a non-null `arm`** equal to that user's persisted arm.
- [ ] Pre-activation event rows (emitted before arm assignment) carry `arm = null`, and the cohorting logic explicitly handles `null`-arm rows (they are attributed by the user's *eventual* arm at cohort time, or excluded from arm-split metrics if the user never activates).
- [ ] A user is assigned an arm **exactly once**, at `profile_confirmed` (00 §8.1), via an atomic, race-safe `UPDATE ... WHERE arm IS NULL`; concurrent triggers never produce two different arms or flip an already-set arm.
- [ ] **HARD — DB-level immutability guard:** the database **rejects any `UPDATE` that changes a non-null `arm`** (a trigger/rule, not merely application code), per 00 §8.1. A direct SQL `UPDATE users SET arm='B' WHERE arm='A'` must fail at the DB layer — verified by an integration test that attempts the update and asserts it errors and the original arm is preserved.
- [ ] Across the whole population, arm assignment is ~50/50 (within binomial tolerance for the observed n) and uses a CSPRNG-quality source (not user-id parity or a guessable hash).
- [ ] **Arm contamination is impossible:** a user's `arm` is read once and consistently; specs `14`/`15` branch on the same persisted value for the user's entire lifetime, so no user ever experiences both the auto-apply and the manual-link behavior.
- [ ] Duplicate or replayed events are **deduplicated** by dedupe key (at-least-once delivery is safe): inserting the same logical event twice yields one row (or is idempotently ignored), so counts are not inflated.
- [ ] "Active in week N" is computed by the documented definition (Technical Notes) and is **timezone-correct** for the user (uses `users.timezone`/`eod_cutoff_local`), so a user acting across timezones is counted in exactly one week N.
- [ ] The dashboard renders the activation funnel with per-step conversion and the activation-rate tile vs the **≥50%** target.
- [ ] The dashboard renders **two** W1–W4 retention cohort grids (arm A and arm B) and a pooled `A W4%` vs `B W4%` comparison.
- [ ] **The dashboard refuses to render a W4 verdict when n < 300/arm** and instead displays the explicit "underpowered — do not conclude" state with the qualitative-study fallback; the verdict number appears **only** when both arms reach ≥300 activated users.
- [ ] Each metric tile shows current value, its `00` §6 target, and a pass / at-risk / fail state: right-swipe→submitted (≥80%), blocked rate (≤15%) with a **by-question-type** breakdown, engine reliability (≥95%), digest open rate (≥40%), callback signal (signal-only, no pass/fail).
- [ ] The success/failure verdict logic is encoded exactly: **success = A W4 ≥25% AND A W4 > B W4**; **failure = A churns by week 2–3 OR A W4 does not separate from B W4** — and is only evaluated when the sample gate passes.
- [ ] Each metric's value matches a hand-checked formula over a seeded fixture of `events`/`applications`/`responses` rows (formulas in Technical Notes), proving the dashboard math.
- [ ] The dashboard is internal-only (admin-auth-gated) and is never reachable from the end-user app.

---

## Edge Cases

- **Event emitted before arm is assigned.** Pre-activation events (`install`, `sign_in`, `resume_uploaded`, early `first_swipe`/`swipe_*`) fire before activation, so `arm = null` at write time. Cohorting attributes a user's rows by the arm they were *eventually* assigned (joined on `users.arm` at query time); users who never activate are excluded from arm-split retention entirely (they never entered the experiment). Funnel steps *above* activation are reported pooled, not arm-split.
- **Duplicate / lost events (at-least-once delivery).** The events path is at-least-once (a retried request or worker may re-emit). Each event carries a **dedupe key** the **caller passes**, deterministic from its natural identity — the **canonical list is 00 §8.1**: `swipe_right:{user_id}:{posting_id}`, `swipe_left:{user_id}:{posting_id}`, `application_*:{application_id}`, `digest_sent:{user_id}:{local_day}`, `digest_opened:{user_id}:{local_day}`, `response_detected:{application_id}:{kind}`, `app_open:{user_id}:{local_day}`. The table has a unique constraint on the key so a replay is idempotently dropped — counts never inflate. Truly lost events (never delivered) are accepted as undercount; instrumentation is in the request path where possible to minimize loss, and `week_n_active` is *derived* from `app_open`/swipe activity rather than separately emitted, so it is reconstructable.
- **User active across timezones.** "Active in week N" uses the user's `timezone`/`eod_cutoff_local` (`00` §4) to bucket activity into local days/weeks, anchored to the user's activation timestamp. A user who travels is still counted in exactly one week N per activity day; no double-counting and no off-by-one at week boundaries.
- **Tiny cohort.** Below 300 activated/arm (the default during most of the beta), the dashboard **flags "underpowered, do not conclude,"** greys the W4 verdict, and never prints a verdict number. Confidence is not faked with a small n (PRD §3, Risk 5). The qualitative-study path (week-2 + week-4 exit interviews, quant = suggestive) is surfaced as the sanctioned fallback.
- **Arm contamination.** A user must never see both the auto-apply (A) and manual-link (B) behaviors. Mitigations: arm is assigned once at `profile_confirmed` and immutable; `14`/`15` read the same persisted `users.arm`; no code path re-rolls or toggles it; a **DB-level guard (hard AC, not optional) rejects any UPDATE changing a non-null `arm`** (00 §8.1). Any detected attempt to change an assigned arm is a hard error at the DB layer, logged, and the original arm is preserved.
- **`week_n_active` computation window.** Week N for a user = the 7-day window `[activation_anchor + 7*(N-1), activation_anchor + 7*N)` in the user's local time. A user is "active in week N" iff they have an `app_open` (or a swipe — same source) within that window. This is computed at query time from durable activity rows, so it is reproducible and back-fillable; it does not depend on a separate event firing at exactly the right moment.
- **Late / out-of-order events.** A delayed event (e.g., a digest open that lands days later, or a backfilled `response_detected`) is bucketed by its own `created_at`/`detected_at`, not by arrival time, so cohorts remain correct after backfill. The dashboard timestamps every tile so a viewer knows the as-of moment.
- **Activation threshold gaming / exactly-5 swipes.** The activation *metric* fires at the *first moment* both conditions hold (resume uploaded AND right+left swipe count ≥5) and is derived at query time. **Arm assignment is decoupled from this** — it happens earlier, at `profile_confirmed` (00 §8.1), so swipe ordering never affects which arm a user gets and there is no null-arm swipe window. The assignment trigger is idempotent (the once-only `WHERE arm IS NULL` invariant covers a double-fire).
- **Cap/empty-feed interaction with retention.** `cap_hit` and `empty_feed` are tracked because a dry feed breaks the retention test (FR-11b): the dashboard surfaces empty-feed frequency so a churn signal from "nothing to swipe" is not mistaken for a churn signal from "automation isn't valued."

---

## Technical Notes

### `events` schema & write path
- Migration adds `events(id BIGSERIAL pk, user_id, name TEXT, props_json JSONB, created_at TIMESTAMPTZ default now())`, plus `arm TEXT NULL` (denormalized for fast cohort splits; also kept inside `props_json`), and `dedupe_key TEXT` with `UNIQUE(dedupe_key)` (nullable for events with no natural key, e.g. nothing requires dedupe). Indexes: `(name, created_at)`, `(user_id, name, created_at)`, `(arm, name)`.
- `EventName` is exported from `@swipr/shared` (`00` §5) as a zod enum / TS union of exactly the **18 `track()`-callable** names. `week_n_active` is **not** a member (it is query-time-derived per 00 §8.1, never tracked), so passing it to `track()` is a type/enum error. `track()` validates against this 18-name enum.
- `track(name, { userId, props, dedupeKey? })`: looks up `users.arm` for `userId` (cache per-request), validates `props` against the per-event schema, computes `dedupeKey` (caller-supplied or derived), inserts with `arm` stamped. On unique-violation of `dedupe_key`, swallow as idempotent success. Never throws to the caller on a benign duplicate; throws on schema/name violation in non-prod.

### Required props per event (the per-event contract)
| Event | Required props (beyond implicit `user_id`, `arm`, `created_at`) | Notes |
|---|---|---|
| `install` | `{ source? }` | First touch; pre-auth → `arm=null`. |
| `sign_in` | `{ method }` (`magic_link`|`google`) | |
| `resume_uploaded` | `{ profile_version, file_size, mime }` | Activation condition #1. |
| `profile_confirmed` | `{ profile_version }` | FR-6. |
| `first_swipe` | `{ posting_id, direction }` | Fired once, on the user's first-ever swipe. |
| `swipe_right` | `{ posting_id }` | Apply intent; denominator for submitted/blocked rates. Dedupe `swipe_right:{user_id}:{posting_id}` (00 §8.1). |
| `swipe_left` | `{ posting_id }` | Dedupe `swipe_left:{user_id}:{posting_id}` (00 §8.1). |
| `cap_hit` | `{ remaining: 0 }` | FR-14/15; retention scarcity signal. |
| `empty_feed` | `{ matched_remaining: 0 }` | FR-11b; dry-feed churn confound. |
| `freetext_approved` | `{ application_id, question_id }` | FR-18 user approval. |
| `application_submitted` | `{ application_id, posting_id, gh_response_id }` | Confirmed submit. Dedupe `application_submitted:{application_id}` (00 §8.1 `application_*:{application_id}`). |
| `application_blocked` | `{ application_id, posting_id, blocked_reason, question_type }` | `question_type` powers the blocked-by-type table. Dedupe `application_blocked:{application_id}`. |
| `application_skipped_closed` | `{ application_id, posting_id }` | FR-20a. Dedupe `application_skipped_closed:{application_id}`. |
| `application_failed` | `{ application_id, posting_id, attempts }` | Hard error after retries. Dedupe `application_failed:{application_id}`. |
| `digest_sent` | `{ digest_date, applied_count, variant }` (`variant: 'digest'|'nudge'`; `applied_count` **may be 0** for a nudge) | FR-25. Dedupe `digest_sent:{user_id}:{local_day}` (00 §8.1). |
| `digest_opened` | `{ digest_date }` | Open-rate numerator. Dedupe `digest_opened:{user_id}:{local_day}` (00 §8.1). |
| `response_detected` | `{ application_id, kind }` (`confirmation`|`rejection`|`interview`) | Callback signal. Dedupe `response_detected:{application_id}:{kind}` (00 §8.1). |
| `app_open` | `{ local_date }` | **Daily**; dedupe key `app_open:{user_id}:{local_day}` (00 §8.1) → at most one/day. Source of DAU + retention activity. |
| `week_n_active` | _(none — not `track()`-callable)_ | **Query-time derivation only** (00 §8.1): materialized from `app_open`+swipe activity at query time, **never written via `track()`**. Listed in 00 §6 as a metric name, but **excluded from the `track()`-callable `EventName` set**; the cohort grid computes it (see window below). |

### A/B arm assignment
- **Trigger:** assignment runs at **`profile_confirmed`** (00 §8.1) — once per user, before the first swipe, so no swipe ever fires under a null arm. (The activation *metric* remains resume + ≥5 swipes per PRD §3/§6; that metric is computed at query time and is independent of the assignment moment.)
- **Mechanism:** `assignArmOnce(userId)` — `UPDATE users SET arm = :coin WHERE id = :userId AND arm IS NULL` where `:coin` is a CSPRNG 50/50 draw. The `AND arm IS NULL` guard makes it race-safe and once-only: a second concurrent call updates zero rows and re-reads the already-set arm. **A DB trigger/rule additionally rejects any `UPDATE` that would change a non-null `arm` — this is the hard immutability AC (00 §8.1), not an optional nicety.**
- **Invariant:** `users.arm` is write-once. It is read by `14`/`15` for behavior branching and joined by this spec for arm-split cohorts. No process ever rewrites it. Pre-activation events keep `arm=null`; the cohort query joins on the final `users.arm`.

### "Active in week N" & cohort math
- **Anchor:** `activation_anchor` = the `created_at` of the **activation-metric** moment (resume + ≥5 swipes — *not* the earlier arm-assignment / `profile_confirmed` moment), in the user's local time. Arm is assigned at `profile_confirmed` (00 §8.1) but the retention clock starts at activation, so a user who confirms a profile yet never reaches ≥5 swipes never enters a cohort.
- **Week N window:** `[anchor + 7·(N−1) days, anchor + 7·N days)` in `users.timezone`.
- **Active in week N:** ∃ an `app_open`/swipe activity row in that window. `week_n_active` is materialized from this, not trusted from a separately-fired event.
- **Cohort cell** (arm X, cohort C, week N) = `count(distinct users in C∩X active in week N) / count(users in C∩X)`.

### Metric formulas (from `00` §6 + PRD §3 — exact)
- **Activation** = `activated / installs`, activated = uploaded resume AND ≥5 swipes. Target ≥50%.
- **W_N retention (per arm)** = `(activated users in arm active in week N) / (activated users in arm)`. **North star = W4, target ≥25%, and arm A > arm B.**
- **Right-swipe→submitted** = `count(application_submitted) / count(swipe_right)` (blocked + failed count against it via the denominator). Target ≥80%.
- **Blocked rate** = `count(application_blocked) / count(swipe_right)`, plus a breakdown grouped by `props.question_type`. Target ≤15%, first-class (never masked).
- **Engine reliability** = `count(application_submitted) / count(attempted)`, attempted = submitted + failed (`00` §6 "confirmed/attempted"). Reported separately so it cannot hide blocked rate. Target ≥95%.
- **Digest open rate** = `count(distinct digest_opened) / count(distinct digest_sent)` over the same `digest_date`. Target ≥40%.
- **Callback signal** = `count(distinct users with ≥1 response_detected by W4) / activated users`. Tracked, **not** targeted.

### Falsifiability & sample-size gate (PRD §3)
- **Min sample for a valid read:** ≥300 activated users **per arm**. Below that, the dashboard sets `readValid = false`, greys all W4 verdict cells, hides the verdict number, and shows the underpowered banner + qualitative fallback (mandatory week-2 + week-4 exit interviews; quant = suggestive only).
- **Verdict (only when `readValid`):** `success = (A.W4 ≥ 0.25) && (A.W4 > B.W4)`; `failure = (A churns by week 2–3) || (A.W4 ≈ B.W4, no separation)`. The spec deliberately does **not** print a confident verdict from an underpowered cohort (PRD Risk 5).

### Security & privacy (global rules)
- `props_json` must **never** contain raw resume content, PII bullets, or secrets — only IDs and small enums. The events table is analytics, not a PII store (PII lives in `profiles`, scoped per L-4). Reviewers reject any `track()` prop carrying free-text resume/answer content.
- Dashboard routes are admin-auth-gated (httpOnly session, `00` §5), rate-limited, and never exposed to end users. No end-user can read another user's events.
- Parameterized queries only for all dashboard aggregations (no string-concatenated SQL).

### Testing (per global testing rules)
- Unit-test `track()`: rejects unknown names, rejects missing required props, stamps the correct arm, dedupes on replay.
- Unit-test `assignArmOnce()`: once-only under concurrency, never flips, ~50/50 over a large sample, CSPRNG source.
- Fixture-test every metric formula against a seeded `events`/`applications`/`responses` dataset with hand-computed expected values.
- Dashboard render tests: underpowered state hides the verdict at `n=299/arm`, reveals it at `n=300/arm`; cohort grid timezone correctness for a multi-timezone user. Verify the rendered dashboard with Playwright (admin-auth happy path + the underpowered banner).
