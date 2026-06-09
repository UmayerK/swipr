# Feature: Applications History & Honesty Layer

> **Metadata**
> - **PRD mapping:** FR-28, FR-29 (PRD §6.8); the treadmill/honesty rationale (`…-overcoming-limitations.md` Limitation 5); success metrics §3 (blocked rate first-class, callback signal "tracked, not targeted"); analytics §8.
> - **Depends on:** `00-architecture.md` (shared contract: §4 `applications`/`responses`, §5 `Application` type, §6 metrics incl. callback signal & blocked-rate, §1 retention/treadmill framing). **Reads** `applications` (written by spec `15` apply-engine) and `responses` (written by spec `16` digest + inbound capture). Does **not** write either table.
> - **Wave:** Wave 1 (parallel, after `00`). The UI can be built early against the **known schema** (§4) using fixtures, before `15`/`16` are live — there is no runtime dependency on those workers, only on the `applications`/`responses` shapes this file freezes against.
> - **Status:** v0 (validation build).
> - **Surfaces:** Web client (new `src/components/history/*` Applications tab + honesty summary header) + read-only server endpoints (`/server/src/routes/applications`).

This spec is the product's **reputational hedge against the feel-good treadmill** (00 §1; PRD Risk 4; Limitation 5). It does two jobs: (1) FR-28 — an **Applications** tab that lists *every* submission with its true state, hiding nothing; (2) FR-29 — an **honesty layer** that shows a *real* response rate when responses exist and an *honest waiting context* when they do not, while deliberately never framing the application count as "more applications = better odds." It is a read-only surface; correctness here means **truthful reflection of the data**, never spin.

---

## Problem

The v0 hypothesis (00 §1) is that early-career seekers stay ≥4 weeks on the *proof of progress* alone, before any callback. The known failure mode (Limitation 5) is the **treadmill**: the user gets a satisfying daily count, gets zero callbacks for weeks, eventually notices the gap between the vanity number and their empty inbox, and the dopamine reverses into resentment — the product is perceived as a dark pattern selling false hope (and, per Limitation 5 / Open Q, a possible FTC dark-pattern exposure).

Two truths must therefore be visible in-app and must never be obscured:

1. **The apply promise can visibly fail.** Some applications are `blocked` (unanswerable required question, FR-19) or `skipped_closed` (role closed before submit, FR-20a) or `failed`. Blocked rate is a **first-class metric** (00 §6, ≤15% target, "never masked"). A history tab that quietly shows only the wins would corrupt the very signal we are measuring and would lie to the user.
2. **Volume is not outcome.** The honest framing is "application **velocity / momentum**" plus a *real* response-rate number once responses arrive — never an implied promise that swiping more improves the user's odds (Limitation 5 recommendation 3).

The "burned new grad" (PRD §4) has *already* sent hundreds of applications into silence. They are primed to detect false hope. The Applications tab is where they verify the product is honest — so it is the single most reputation-sensitive surface in v0.

---

## Scope

### In scope
- An **Applications** tab listing **every** application row for the user (all states: `submitted | blocked | skipped_closed | failed | queued`), most-recent-first, grouped by day. (FR-28)
- Per-item display: **company, title, state, date**, and the **confirmation id** (`gh_response_id`) when `submitted`; plain-language **reason** when `blocked` or `skipped_closed`. (FR-28)
- Honest surfacing of `blocked` and `skipped_closed` — these are shown in the same list as first-class items, not filtered out or buried. (FR-28; 00 §6 blocked-rate)
- **State filter** (All / Submitted / Blocked / Closed / Failed / In progress) so a user can audit failures directly.
- An **honesty / summary header**: applied count **today** and **this week** (framed as velocity/momentum), and a **real response rate** = `count(responses for user's submitted apps) / count(submitted)` **only once ≥1 response is detected**; plus a **callback count**. (FR-29)
- The **zero-responses honest context**: when no responses are detected yet, show the realistic "applications are in; responses typically take 1–3 weeks" line (mirrors digest copy FR-25) — **no percentage, no hype number**. (FR-29)
- **Empty state** (zero applications yet) with honest, non-promissory copy.
- **Blocked-item detail**: the plain reason + a short "what you could do" (e.g. "this role asked for a cover letter we don't draft in v0 — you can apply directly"), with a link to the real posting.
- **Pagination** for long history (most-recent-first, page/cursor).
- A frozen, exact **copy do/don't list** (the anti-dark-pattern contract) that all copy on this surface must follow.
- Read-only API: `GET /api/v1/applications` (list, filter, paginate) and `GET /api/v1/applications/stats` (summary header numbers).
- Emit no *new* event names; this surface may emit existing `app_open` on view (00 §6). It **consumes** `response_detected` indirectly (the rows are already written by `16`).

### Out of scope
- **Writing** `applications` or `responses`, detecting responses, parsing inbound email, or transitioning application state — all owned by spec `15` (apply outcomes) and spec `16` (inbound capture → `responses`). This tab only **reads**.
- The EOD digest email itself (FR-25/26) — spec `16`. (This tab and the digest share the *same* honesty copy contract; the contract lives here and `16` references it, but the email is built there.)
- The swipe deck, cap, and the post-swipe congrats/affordance — spec `14`.
- A/B arm assignment and the retention dashboard / analytics rollups (00 §6 metrics for the *operator*) — spec `18`. This tab is the *user-facing* honesty layer, not the internal dashboard.
- Any "improve your response rate" coaching content beyond the single honest framing line (full coaching is post-v0, Limitation 5 / roadmap).
- Real-time push/websocket updates — v0 refetches on tab open / pull-to-refresh.

---

## UX Notes

### Layout
The Applications tab has two regions: a **summary header** (honesty layer) pinned at top, and a **filtered, paginated list** below.

### Summary header (the honesty layer)
Renders these numbers and **only** these, with this framing:

| Element | Value | Framing / copy rule |
|---|---|---|
| **Today** | `count(submitted today)` | "**N applications today**" — labeled as momentum, never "N closer to a job." |
| **This week** | `count(submitted this week)` | "**N this week**" — running velocity. |
| **Response rate** | `responses / submitted`, **only if ≥1 response** | "**X% response rate** (N of M heard back)". Shown *only* when a response exists; framed as observed fact, never as something volume improves. |
| **Callbacks** | `count(responses where kind ∈ {interview})`, and a softer "heard back" count for `confirmation`/`rejection` | "**N heard back**" / "**N interview invites**". A real-outcome signal blended in (Limitation 5 rec 1). |
| **Zero-response context** | shown *instead of* response rate when `responses = 0` | "**Your applications are in. Responses typically take 1–3 weeks** — we'll show your response rate here as soon as employers reply." No number, no hype. |

The header must visually subordinate volume to outcome: the response-rate / waiting-context block is at least as prominent as the count, so the user never reads the count as the success metric.

### List
- **Order:** most-recent-first by `submitted_at` (fallback `created_at` for non-submitted states), grouped under day headers ("Today", "Yesterday", "Mon, Jun 8").
- **Filter bar:** chips — All · Submitted · Blocked · Closed · Failed · In progress. Counts per chip optional. "All" is default and **includes failures** (honesty: the default view is the truthful whole).
- **Row anatomy:** company logo/initials · **title** · **company** · a **state badge** · the date/time. Submitted rows additionally show a small "Confirmed · `{gh_response_id}`" affordance. Blocked/closed/failed rows show a one-line plain reason inline and are tappable to detail.

State badges (neutral, non-alarming, but honest — failures are not hidden, just not catastrophized):

| State | Badge label | Tone |
|---|---|---|
| `submitted` | "Submitted" (+ "Confirmed" if `gh_response_id`) | positive, factual |
| `queued` | "In progress" | neutral |
| `blocked` | "Couldn't submit" | honest, explained on tap |
| `skipped_closed` | "Role closed" | honest, explained on tap |
| `failed` | "Didn't go through" | honest, explained on tap |

When a `submitted` row later gains a `rejection` response, the row gains a small "Heard back: not moving forward" line — the history stays truthful and is never edited to hide the rejection.

### Blocked / closed item detail
Tapping a non-submitted row opens a detail panel:
- **What happened** in plain language (from `blocked_reason` mapped to human copy; for closed: "This role closed before we could submit").
- **What you could do** — a constructive, non-promissory next step (e.g. "Apply directly on the company's site" with the posting `url`; or for blocked-on-cover-letter: "This role wanted a cover letter, which we don't write in v0").
- Never implies the failure is the user's fault, and never claims a retry will succeed.

### Empty state (zero applications)
Honest and inviting, not promissory: "**No applications yet.** Swipe right on a role to apply — they'll show up here with their status." Links back to the deck. No fake numbers, no "you're on your way to a job" copy.

### Copy guidelines — the anti-dark-pattern contract (FR-29)
This list is **binding** for every string on this surface (and is referenced by the digest, spec `16`):

**Do**
- Frame the count as **velocity / momentum** ("N applications today", "your pace this week").
- Show the **real** response rate **only** when ≥1 response exists, as observed fact ("X% have replied so far").
- When responses = 0, state the **honest waiting context** ("responses typically take 1–3 weeks").
- Show `blocked` / `skipped_closed` / `failed` **plainly**, with a real reason.
- Use neutral, factual outcome language ("heard back", "not moving forward", "couldn't submit").

**Don't**
- ❌ Imply or state that **more applications improve odds** ("apply more to get hired faster", "X more to land a job").
- ❌ Show a **fabricated or placeholder** response-rate number when no responses exist (e.g. "0%" framed as performance, or an aspirational "industry avg 3%").
- ❌ **Hide, collapse, or de-emphasize** failures to inflate the apparent success count.
- ❌ Use **streak / loss-aversion** mechanics ("don't break your streak!") — Limitation 5 explicitly warns these reverse into abandonment.
- ❌ Use guilt or urgency ("you haven't applied today", "you're falling behind").
- ❌ Promise or imply a **callback / interview** is coming.

---

## Acceptance Criteria

- [ ] The Applications tab lists **every** `applications` row for the authenticated user across **all five states** (`submitted`, `blocked`, `skipped_closed`, `failed`, `queued`) — verifiable by seeding one row of each state and confirming all five appear in the default "All" view.
- [ ] Items are ordered **most-recent-first** and grouped by day; the newest application appears at the top under a "Today"/dated header.
- [ ] Each item shows **company, title, state badge, and date**; a `submitted` item additionally shows its **confirmation id** (`gh_response_id`) when present.
- [ ] **Blocked applications appear in the list** (not hidden) with a **human-readable reason** derived from `blocked_reason`; tapping opens a detail panel with "what happened" + "what you could do".
- [ ] **`skipped_closed` applications appear** with a "Role closed" badge and the honest explanation; they are never shown as "submitted".
- [ ] **When `responses = 0` for the user, the UI shows no response-rate percentage** and instead shows the honest waiting context ("responses typically take 1–3 weeks") — asserted by a test seeding `submitted` apps but zero `responses`.
- [ ] **When ≥1 response is detected, a real response rate is shown** = `round(distinct_responded_apps / submitted * 100)`, where `distinct_responded_apps` = the number of **distinct submitted applications that have ≥1 `responses` row** (multiple emails about one app do not inflate it) — asserted by seeding M submitted apps and N responses spread across **N distinct applications** (N ≤ M), then checking the rendered percentage equals `round(N / M * 100)` and the supporting "(N of M heard back)" count.
- [ ] The summary header shows **applied-today** and **applied-this-week** counts, computed in the user's **local calendar day/week** from `users.timezone` (the single 00 §5 user-day rule — `eod_cutoff_local` controls only digest send time, never which day a submission counts toward), and labels them as velocity/momentum.
- [ ] **(a) Deterministic anti-dark-pattern lint:** an automated test over the single copy module asserts that **none** of the enumerated forbidden substrings from the Don't list appear in any string — exact, mechanically checkable list: `more applications`, `better chances`, `better odds`, `improve your odds`, `closer to a job`, `land a job`, `get hired faster`, `don't break`, `streak`, `falling behind`, `you haven't applied`. A match fails CI.
- [ ] **(b) Manual copy-review checklist item:** because "**implies**" (vs literal substrings) cannot be lint-asserted, a launch-checklist review item requires a human to read every string on this surface and confirm none *implies* "more applications = better odds" or an incoming callback. This is a sign-off item, not an automated gate.
- [ ] A `submitted` application that **later gains a `rejection` response** updates in place to show "heard back / not moving forward" **without removing it from history** — re-fetch reflects the new `responses` row, and the original submission record is unchanged.
- [ ] The **state filter** works: selecting "Blocked" shows only `blocked` rows; "All" (default) includes `failed` and `blocked` rows (failures are not excluded from the default view).
- [ ] **All-blocked case:** seeding **only** `blocked` rows (zero `submitted`) shows every blocked row honestly with reasons, shows **no** response-rate (and the zero-response waiting context), and the header's applied-today / applied-this-week counts are **submitted-only** — blocked rows are **not** counted as submitted — asserted by seeding N `blocked` + zero `submitted` and confirming both header counts read 0 and no response-rate percentage renders.
- [ ] The **empty state** renders when the user has zero applications, with non-promissory copy and a link back to the deck — no numbers shown.
- [ ] **Long history paginates**: with >50 applications, the list loads a first page and fetches more on scroll / "load more"; the response-rate and counts in the header are computed over the **full** set (via `/stats`), not just the loaded page.
- [ ] All endpoints are **read-only** and **scoped to the authenticated user** (a user cannot fetch another user's applications); requests/responses validate against the shared `Application` zod type (00 §5).
- [ ] No free-text field (`blocked_reason`, company/title) is rendered as raw HTML — rendered as text (XSS-safe).

---

## Edge Cases

- **Zero applications yet:** show the empty state (above). The summary header shows the zero-response waiting context with **no** counts framed as performance ("0 applications today" is acceptable as a neutral fact; "you're behind" is not).
- **All applications blocked (apply promise visibly failing):** this is the high-blocked-rate scenario the 00 §6 metric watches (≤15% target, first-class). The tab shows **every** blocked row honestly with reasons; the header still shows the (now zero) submitted count truthfully and does **not** invent a response rate. This is a *tracked first-class signal*, not something to mask — if a user's history is all "couldn't submit", the UI says so plainly and offers the "apply directly" next step. (Do not show a misleading "N applications today" that counts blocked attempts as submissions — the count in the header is **submitted only**.)
- **Responses detected but ambiguous kind:** `responses.kind ∈ {confirmation | rejection | interview}`. If a row's `kind` is `confirmation` (mere acknowledgement, not a callback), it counts toward "heard back / response rate" but **not** toward the "interview invites" callback count — do not over-claim an acknowledgement as a callback. If `kind` is genuinely ambiguous/unknown (e.g. capture parsed but couldn't classify — owned by `16`), treat it as a generic "heard back" and never upgrade it to "interview". The UI must degrade toward the *weaker* honest claim, never the stronger.
- **A submitted application later detected as rejected:** keep the submission in history (it *was* submitted — truthful), add the rejection as a `responses` row reflected as "not moving forward". The response rate **includes** rejections in the numerator (a rejection is still a response) — the figure is "response rate", not "success rate", and the copy says "heard back", never "succeeded". History is append-only from the user's view; nothing is rewritten to look better.
- **Very long history (hundreds of applications):** paginate the list (cursor on `created_at`/id, most-recent-first); compute header stats server-side over the full set via `/stats` so the rate is correct regardless of how many rows are loaded. Don't load the whole history into the client.
- **User expects callbacks that aren't coming:** the copy must not over-promise (binding Don't list). When response rate is low or zero, the surface states the honest waiting context and (when responses exist) the *real* low number — it never softens reality with an aspirational or fabricated figure. This is the explicit reputational hedge (Limitation 5).
- **`queued` application that has been stuck for a long time:** show as "In progress" honestly; if `15` marks it `failed` after retries (FR-20), it transitions to "Didn't go through" on next fetch. The tab never silently drops a stuck row.
- **Duplicate-guard interaction:** because `applications` is `UNIQUE(user_id, dedupe_key)` (00 §4), a logical role appears at most once in history — no duplicate rows to dedupe in the UI.
- **Timezone day boundary:** "today"/"this week" use the user's **local calendar day** from `users.timezone` — the single 00 §5 user-day rule (`eod_cutoff_local` controls only the digest *send time*, never which day an item counts toward). Spec `16` uses the identical rule, so the tab counts and the EOD digest never disagree.
- **Account deletion (L-7):** after deletion the history is purged with the rest of the user's records (FR-3); this read-only tab simply returns empty/404 for a deleted user — it implements no retention of orphaned application rows.

---

## Technical Notes

### Data sources (read-only; shapes frozen by 00 §4)
- `applications(id, user_id, posting_id, profile_version, state, gh_response_id, attempts, blocked_reason, submitted_at, created_at)` — `state ∈ queued | submitted | blocked | skipped_closed | failed`. Written by spec `15`; **read** here.
- `responses(id, application_id, kind, detected_at, source)` — `kind ∈ confirmation | rejection | interview`. Written by spec `16`; **read** here.
- `postings(... title, location, url ...)` and `companies(... name ...)` — joined for display (company name, title, posting link). Read-only.

This spec adds **no columns**. If display needs a field not in §4 (it should not), that requires a 00 amendment first (00's "do not add columns another spec depends on" rule).

### API contract (REST/JSON, `/api/v1/*`, auth via httpOnly session cookie — 00 §5)
- `GET /api/v1/applications?state={all|submitted|blocked|skipped_closed|failed|queued}&cursor={id}&limit={n≤50}`
  - Returns `{ items: Application[], nextCursor }`, scoped to `req.session.userId`. Each item is the shared `Application` shape (00 §5) joined with `{ company_name, title, url, posting_location, responses: { kind, detected_at }[] }` for render. Ordered `submitted_at DESC NULLS LAST, created_at DESC`.
- `GET /api/v1/applications/stats`
  - Returns `{ submitted_today, submitted_this_week, submitted_total, responses_total, interview_count, response_rate | null }` computed **server-side over the full set**. `response_rate` is `null` when `responses_total = 0` (the client uses `null` to choose the waiting-context copy — there is no "0%" performance number). Day/week boundaries use the user's **local calendar day** from `users.timezone` (the 00 §5 user-day rule; `eod_cutoff_local` is send-time only), matching spec `16`.
- Standard status codes; `401` unauthenticated; rows are **always** filtered by `user_id` server-side (no client-supplied user id is trusted — authorization on every read, global rule).

### Response-rate definition (FR-29, exact)
- `response_rate = responses_for_submitted / submitted_total`, where the numerator counts **distinct applications that have ≥1 `responses` row** (not raw response count — multiple emails about one app don't inflate it).
- Denominator is `submitted_total` (state = `submitted`), **not** total applications — blocked/closed/failed are not "submitted" and must not dilute or inflate the rate. The label is **"response rate"** (responses ÷ submitted), explicitly not a success rate.
- `interview_count` counts apps with a `responses.kind = 'interview'`. `confirmation`/`rejection` count toward responses but not interviews (edge case above).
- When `submitted_total = 0`, `response_rate = null` (avoid divide-by-zero and avoid implying performance) and the UI shows the empty/waiting context.

### Client (Wave-1 buildable against fixtures)
- New `src/components/history/ApplicationsTab.tsx` (list + filter chips + pagination), `ApplicationsSummaryHeader.tsx` (honesty header), `ApplicationItem.tsx`, `BlockedDetail.tsx`, `EmptyState.tsx`.
- Because the schema (00 §4) is frozen, build against typed **fixtures** for all five states + the four response scenarios (none / confirmation / rejection / interview) before `15`/`16` are live. No runtime dependency on those workers.
- Map `state` → badge label + tone via a single `STATE_PRESENTATION` table (centralized so copy is auditable against the Don't list). Map `blocked_reason` → human copy via a `BLOCKED_REASON_COPY` table with a safe generic fallback ("We couldn't complete a required question on this role").

### Copy as a testable contract
- All user-facing strings on this surface live in one module (e.g. `src/components/history/copy.ts`) so the **deterministic lint AC (a)** can assert no string contains any enumerated forbidden substring (`more applications`, `better chances`, `better odds`, `improve your odds`, `closer to a job`, `land a job`, `get hired faster`, `don't break`, `streak`, `falling behind`, `you haven't applied`). This makes the literal half of the anti-dark-pattern requirement (FR-29) **mechanically verifiable**; the "implies" half is the **manual review checklist item (b)** — a lint cannot catch implication.

### Security / quality (global rules)
- Every read authorizes by session `user_id`; no IDOR (a user cannot read another's applications by id).
- Render `blocked_reason`, company, title, and any captured response text as **text, never HTML** (XSS — these can originate from Greenhouse/employer content).
- Posting links open with `rel="noopener noreferrer" target="_blank"`.
- Explicit typed errors; user-facing messages never leak internals (e.g. raw Greenhouse error bodies are mapped to the human `BLOCKED_REASON_COPY`, not surfaced verbatim).
- No PII beyond the user's own data is ever returned; `responses` raw email bodies are **not** exposed by this API (only `kind` + `detected_at`) — capture/storage policy is owned by `16`/`19`.
