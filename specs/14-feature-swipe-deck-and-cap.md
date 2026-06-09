# Feature: Swipe Deck & Right-Swipe Cap

> **Metadata**
> - **PRD mapping:** FR-12, FR-13, FR-14, FR-15 (PRD §6.4); analytics §8; data model §7.3.
> - **Depends on:** `00-architecture.md` (shared contract: §4 `swipes`/`swipe_ledger`, §5 `FeedCard`/`SwipeRequest`, §6 events, **§8.1 cross-spec ownership** — 14 owns the entire swipe endpoint + `swipe_ledger` row). **Consumes the feed** produced by spec `13` (ingest+match → `FeedCard[]`, empty-feed state). **Right-swipe (arm A) hands off** to the apply path owned by spec `15` (apply-engine) via the after-commit transactional outbox (00 §8.1); the **arm branch itself lives in 14's swipe handler**, arm *assignment* owned by spec `18`.
> - **Wave:** Wave 1 (parallel, after `00`).
> - **Status:** v0 (validation build).
> - **Surfaces:** Web client (`src/components/swipe/*`) + server endpoints (`/server/src/routes/swipes`, `/server/src/services/cap`).

This spec **wires the already-working swipe demo** (`src/components/swipe/SwipeDemo.tsx`, `SwipeCard.tsx`, `CongratsOverlay.tsx`) to the **real feed and the real cap**. It is not a rebuild of the swipe interaction — drag, buttons, keyboard, reduced-motion, and the congrats overlay already exist and are preserved verbatim. The work is: (1) map `FeedCard` → the card view model, (2) persist swipes to `swipes`, (3) enforce the server-authoritative right-swipe cap via `swipe_ledger`, (4) render the cap-hit paywall stub, and (5) emit the four swipe events tagged with `arm`.

---

## Problem

A user who has uploaded a resume and reached a matched feed (spec `13`) needs to make per-role keep/skip decisions quickly, and each decision must become durable intent the backend can act on. Two things are missing from the existing demo:

1. **It is mock-only.** `SwipeDemo` reads a hardcoded `jobs` array from `src/lib/jobs.ts` and the "applied" counter is local state. Nothing is persisted; a right-swipe does not become an application.
2. **There is no cap.** The retention hypothesis (00 §1) depends on a scarcity mechanic — 5 right-swipes to start, +3/day — that makes daily return meaningful and stubs the future paywall. Without a **server-authoritative** cap, a client clock could be trusted to mint free swipes, and the A/B retention read (00 §6) would be corrupted.

The "burned new grad" (PRD §4) is exhausted by form-filling; the swipe must stay instant (sub-frame), so persistence and cap checks must be optimistic on the client and reconciled with the server, never blocking the animation.

---

## Scope

### In scope
- Map the real `FeedCard` (00 §5) into the existing `SwipeCard` view model (today `src/lib/jobs.ts:Job`, which becomes a **client-only view model** per 00 §5, no longer mock data).
- Render per FR-12: company, title, location, salary (if available), a short AI one-line "why this fits you," and the posting link.
- Persist every swipe (left and right) to `swipes` via `POST /api/v1/swipes`, honoring `UNIQUE(user_id, posting_id)`.
- Server-authoritative right-swipe cap in `swipe_ledger`: start 5, refill +3 / 24h, hard ceiling 15. Left-swipes unlimited.
- Cap-hit deck state (FR-15): "come back tomorrow / join membership waitlist" **paywall stub** (no charge, no payment integration).
- Remaining-swipes counter in the UI, sourced from the server ledger.
- Deck states: loading, normal, cap-hit, empty-feed (delegated to spec `13`), congrats overlay (preserved).
- Emit `first_swipe`, `swipe_right`, `swipe_left`, `cap_hit`, each tagged with the user's `arm` (00 §6).
- Account for **both A/B UX paths** on right-swipe: arm A hands off to auto-apply (spec `15`'s queue); arm B opens the real posting link for manual submit. Per 00 §8.1, **the arm branch lives in this spec's swipe handler** (14 owns the route): arm A → write the apply-intent outbox row (relay enqueues post-commit); arm B → return the real application `url` for manual submit (no enqueue). Arm *assignment* is still owned by `18` (at `profile_confirmed`). This spec ensures the deck supports both outcomes (the congrats overlay shows for A; an "opening application…" affordance + link open for B).
- Preserve existing interactions: drag-to-swipe, tap ✓/✕ buttons, keyboard arrows, reduced-motion (`src/lib/useReducedMotion.ts`).

### Out of scope
- The feed query, matching, dedupe, and empty-feed copy/source — owned by spec `13` (this spec **consumes** `FeedCard[]` and **renders** spec 13's empty state).
- The apply engine, Greenhouse submission, free-text approval sheet, blocked/closed application states — owned by spec `15`.
- Real payments / membership / waitlist persistence beyond a stub CTA — deferred (00 §9; PRD §2 non-goals). The waitlist button may POST a no-op/`waitlist_join` interest event but charges nothing.
- A/B arm assignment itself (done at activation, owned by spec `11`/`18`); this spec only reads `user.arm`.
- History/Applications tab — spec `17`.
- The marketing landing page's existing `SwipeDemo` usage; it may keep mock data OR be retired in favor of the authenticated deck (decision is non-blocking; default: keep the marketing demo, build the authenticated deck as a sibling `SwipeDeck` so the demo is not regressed).

---

## UX Notes

### Deck states

| State | Trigger | Render |
|-------|---------|--------|
| **Loading** | Feed request in flight, or ledger not yet known | Skeleton card stack (3 placeholder cards) + spinner; action buttons disabled; counter shows `—`. |
| **Normal** | ≥1 card + `remaining > 0` (or top action is a left-swipe) | The existing 3-deep card stack. Counter shows `{remaining} swipes left`. ✓/✕ buttons, drag, arrows all active. |
| **Cap-hit (paywall stub)** | A right-swipe is attempted with `remaining === 0`, OR `remaining === 0` on entry | Replace the stack with the paywall-stub panel: headline "You're out of swipes for today," next-refill countdown ("more in 5h 12m"), and two CTAs: **"Come back tomorrow"** (dismiss) and **"Join membership waitlist"** (stub — records interest, no charge). **Left-swipes remain available** if cards remain (user can still skip/curate; only right-swipe is blocked). Emit `cap_hit` once per entry into this state. |
| **Empty feed** | `0` cards remain and not cap-hit | Render spec `13`'s empty-feed component/copy ("no new matches today, check back tomorrow"). This spec does not author the copy; it delegates. |
| **Congrats overlay** | Right-swipe committed, arm A | Existing `CongratsOverlay` (preserved). For arm B, show a brief "Opening application…" affordance instead and open `posting.url` (see A/B below). |

### Remaining-swipes counter
- Always reflects the **server ledger** value, not a client tally. On optimistic right-swipe, decrement locally; reconcile to the server's returned `remaining` on response. The existing demo's "applications sent" / "reviewed" counters are replaced by a single authoritative "swipes left" plus an optional session "reviewed" count.

### A/B right-swipe paths (account for both; branch lives in 14's swipe handler per 00 §8.1, arm assignment owned by 18)
- **Arm A (auto-apply):** right-swipe → `POST /swipes` → on success show `CongratsOverlay` ("Application sent" / "submitted automatically"). The actual enqueue/submit is spec `15`.
- **Arm B (manual control):** right-swipe → `POST /swipes` (still recorded as intent + decrements cap identically, so the cap mechanic is symmetric across arms) → then **open `posting.url`** in a new tab for the user to submit manually. No congrats-"submitted" claim is shown for arm B (it would be false); instead a neutral "Opening the application…" affordance. This keeps the retention comparison honest (00 §6).
- The deck reads `user.arm` from session and selects the post-swipe affordance accordingly. If `arm` is unknown, default to the neutral arm-B affordance (never claim a submission that did not happen).

### Preserved interactions (no behavior change)
- **Drag-to-swipe:** `SwipeCard` `THRESHOLD`/velocity logic unchanged.
- **Buttons:** ✓ (apply/right) and ✕ (skip/left) call `topRef.current?.swipe(dir)` as today.
- **Keyboard:** `ArrowRight`/`ArrowLeft` map to right/left as today.
- **Reduced motion:** when `useReducedMotion()` is true, fly-out/spring animations collapse to instant transitions and confetti is suppressed in `CongratsOverlay`; the decision + persistence still fire.

---

## Acceptance Criteria

- [ ] A `FeedCard` from spec `13` renders in the card with company, title, location, salary (or a graceful "Salary not listed" when absent), the AI one-line "why this fits you," and a working posting link — all sourced from `FeedCard`, with zero references to the mock `jobs` array in the authenticated deck.
- [ ] A left-swipe (drag, ✕ button, or `ArrowLeft`) writes a `swipes` row with `direction='left'` and **does not** decrement `swipe_ledger.remaining`; that card never resurfaces in any future feed (enforced by spec 13's "exclude already-swiped" query reading `swipes`).
- [ ] A right-swipe (drag, ✓ button, or `ArrowRight`) writes a `swipes` row with `direction='right'`, decrements `swipe_ledger.remaining` by exactly 1 on the server, and returns the new `remaining` to the client.
- [ ] **A 6th right-swipe within a 24h window is rejected server-side with the single cap-hit contract — HTTP 429 with body `{ error: 'cap_exhausted', remaining: 0 }` — and no `swipes` row is created for that attempt.** The client surfaces the cap-hit paywall stub instead of a congrats/open affordance.
- [ ] Left-swipes are unlimited: a user can perform >5 left-swipes in a window with no cap rejection and `remaining` unchanged.
- [ ] The cap **refills +3 every 24h from `swipe_ledger.last_refill_at`**, computed **server-side** from server time (a manipulated client clock cannot mint swipes), and never exceeds the hard ceiling of 15 stored.
- [ ] Entering the cap-hit state emits exactly one `cap_hit` event (tagged `arm`); re-renders within the same cap-hit state do not re-emit.
- [ ] The very first swipe of a user's lifetime (left or right) emits `first_swipe` (tagged `arm`) in addition to `swipe_left`/`swipe_right`.
- [ ] Every committed swipe emits `swipe_right` or `swipe_left`, each tagged with the user's `arm`.
- [ ] The remaining-swipes counter displays the server ledger value and updates to the server-returned `remaining` after each right-swipe response (not from a local-only tally).
- [ ] Arm A right-swipe shows the `CongratsOverlay`; arm B right-swipe opens `posting.url` and shows a neutral "opening application" affordance (no "submitted" claim).
- [ ] With `prefers-reduced-motion: reduce`, swipes complete instantly (no fly-out/spring), confetti is suppressed, and persistence + events still fire.
- [ ] The `POST /api/v1/swipes` request and response are validated against the shared `SwipeRequest` zod schema (00 §5) on both client and server.
- [ ] Duplicate `POST /swipes` for the same `(user_id, posting_id)` is idempotent: the `UNIQUE` constraint causes the second to be a no-op success (returns the existing swipe + current `remaining`), and `swipe_ledger` is decremented at most once for that posting.

---

## Edge Cases

- **Rapid double-swipe on the same card** (e.g. button + keypress firing twice before exit): the `UNIQUE(user_id, posting_id)` constraint makes the second `POST` idempotent. Server returns the existing row and does **not** double-decrement the ledger. Client guards by disabling the top card's controls between `onDecision` and `onExited`.
- **Right-swipe with 0 remaining:** blocked on **both** layers. Client checks the known `remaining` and, if `0`, routes to the cap-hit state without optimistic decrement; server independently rejects (defense in depth — client value may be stale). No `swipes` row, no ledger change.
- **Card closed since render** (posting `closed_at` set after the feed was served): this spec lets the server / apply engine (spec `15`) reject the downstream application as `skipped_closed`; the swipe row itself may still be written as intent. The deck surfaces this gracefully via the apply outcome (owned by 15/17), not by blocking the swipe — the user is never shown a false "submitted." For arm B, an opened link to a closed posting is the user's normal experience (Greenhouse shows the closed page).
- **Offline / failed `POST /swipes`:** optimistic UI advances the card immediately; the swipe is queued client-side and retried with backoff. On reconcile, if the server reports the cap was already exhausted (the optimistic right-swipe should not have been allowed), roll the deck into the cap-hit state and correct the counter to the server `remaining`. Never silently drop a swipe; never double-apply on retry (idempotent by `posting_id`).
- **Refill exactly at the 24h boundary across timezones:** refill is computed purely from server UTC time vs `last_refill_at` (00: server-authoritative). The user's `timezone`/`eod_cutoff_local` govern the **digest**, not the cap refill; the cap window is a rolling 24h from `last_refill_at`, immune to client TZ. A swipe attempted at the exact boundary first runs the refill computation, then the cap check, so a boundary swipe sees the refilled count.
- **Reduced-motion users:** see acceptance criteria — instant transitions, no confetti, full persistence/events.
- **Very long title / company:** truncate with ellipsis (e.g. `line-clamp-2` on title, `truncate` on company/location) so the card layout never overflows; the full text remains available via `title` attribute / the posting link.
- **Counter desync after concurrent tabs/devices:** the server ledger is the single source of truth; each `POST /swipes` response carries the authoritative `remaining`, so any tab reconciles on its next swipe or on a lightweight ledger refetch.
- **`first_swipe` exactly-once:** derive `first_swipe` from the absence of any prior `swipes` row for the user (server-side check on the first persisted swipe), not from client state, so it cannot fire twice across sessions/devices.

---

## Technical Notes

### View-model mapping (FR-12)
`FeedCard` (00 §5, zod-typed in `@swipr/shared`) is mapped to the existing `SwipeCard` props. The old `src/lib/jobs.ts:Job` becomes a **client-only view model** (00 §5) — keep its shape for the card, but populate it from `FeedCard`, not the mock array. Suggested mapping:

| Card field (`Job` view model) | `FeedCard` source |
|---|---|
| `id` | `FeedCard.posting_id` (used as the swipe key + `posting_id` in the request) |
| `role` | `FeedCard.title` |
| `company` | `FeedCard.company` |
| `location` | `FeedCard.location` (+ `remote` flag → "Remote · …") |
| `salary` | `FeedCard.salary` if present, else "Salary not listed" |
| **why-fit line** (new) | `FeedCard.why_fit` (00 §5 canonical — the field is `why_fit`, not `why`; the AI one-line "why this fits you") |
| **posting link** (new) | `FeedCard.url` |
| `match` | `FeedCard.score` mapped to 0–100 (display only) |
| `accent` / `initials` / `tags` | derived client-side (deterministic accent from company hash; initials from company; tags from `FeedCard` skills/labels if provided, else omit) |

`SwipeCard` gains two presentational fields: the why-fit line (render under salary) and a posting-link affordance (small "View posting" link that opens `url`; opening it must **not** trigger a swipe — stop propagation). Existing fields stay.

### API contract
- `POST /api/v1/swipes` — body validated by shared `SwipeRequest` zod schema: `{ posting_id: string, direction: 'left' | 'right' }` (right ⇒ apply intent per FR-13). Auth via the httpOnly session cookie (00 §5).
  - **Left:** insert `swipes` row; no ledger change; emit `swipe_left` (+ `first_swipe` if first). Return `{ ok: true, remaining }`.
  - **Right:** run refill, then atomically (single Postgres transaction — 14 owns this whole txn per 00 §8.1): lazily upsert the `swipe_ledger` row (`remaining = 5` on first swipe); check `remaining > 0`; if not → cap-hit response (**HTTP 429** + body `{ error: 'cap_exhausted', remaining: 0 }`), emit `cap_hit`, write **no** swipe row. If ok → insert `swipes` row (on `UNIQUE` conflict, treat as idempotent no-op and do not re-decrement), decrement `swipe_ledger.remaining`, emit `swipe_right` (+ `first_swipe` if first), and — for **arm A** — write an **apply-intent outbox row in the same txn** (do **not** enqueue to Redis inside the Postgres txn). **After commit**, a relay enqueues to spec `15`'s BullMQ `apply` queue with a deterministic `jobId = apply:{user_id}:{posting_id}` (00 §8.1 — transactional outbox; the deterministic jobId dedupes at the queue layer). Arm B writes no outbox row and does nothing server-side beyond recording intent. Return `{ ok: true, remaining }`.
- Status codes: `201`/`200` success, **`429` cap exhausted (single contract — body `{ error: 'cap_exhausted', remaining: 0 }`)**, `409`→handled as idempotent success, `401` unauthenticated, `422` schema-invalid.

### Cap logic (FR-14) — server-authoritative
- `swipe_ledger(user_id, remaining, last_refill_at)`. On every right-swipe (and optionally a ledger GET):
  1. `elapsed = now_utc − last_refill_at`; `windows = floor(elapsed / 24h)`.
  2. If `windows ≥ 1`: `remaining = min(15, remaining + 3 * windows)`; `last_refill_at += windows * 24h`.
  3. Then evaluate the cap check against the refilled `remaining`.
- Initial row: per 00 §8.1, **spec `14` owns the entire swipe endpoint and the `swipe_ledger` row** — the row is lazily upserted with `remaining = 5`, `last_refill_at = now` **on the first swipe** (no separate "feed-serve" creation path). The lazy upsert runs inside the same swipe transaction (see API contract).
- **Constants** (centralize in `@swipr/shared` so client and server agree): `CAP_START = 5`, `CAP_REFILL = 3`, `CAP_REFILL_INTERVAL_MS = 24h`, `CAP_CEILING = 15`. Client uses them only for display/optimistic guards; the server is authoritative.
- Refill must use **server clock only** — never accept a client-supplied timestamp (security: client-clock manipulation must not mint swipes).

### Events (00 §6) — every event tagged with `arm`
- `first_swipe` (once, server-derived), `swipe_right`, `swipe_left`, `cap_hit`. Emit server-side on the authoritative action so client retries/optimism cannot double-count. `props_json` carries `{ posting_id, arm }` (and `remaining` for `cap_hit`). The optional `waitlist_join` from the paywall stub is interest-only and not part of this spec's required taxonomy.

### Client wiring
- New authenticated `SwipeDeck` component built by adapting `SwipeDemo` (do not regress the marketing demo). Replaces `jobs` source with `FeedCard[]` from spec `13`'s feed hook; replaces local "applied" counter with the ledger-backed remaining counter; on `onDecision('right')`/`('left')` fires the optimistic `POST /swipes` then reconciles `remaining`.
- Preserve `SwipeCardHandle.swipe`, the 3-deep stack (`VISIBLE = 3`), `topRef`, keyboard listeners, and `useReducedMotion()` gating (collapse animations + suppress confetti when reduced).
- Cap-hit panel and paywall stub are new presentational components inside the deck; empty-feed renders spec `13`'s component.

### Security / quality (global rules)
- Validate `SwipeRequest` with shared zod on client **and** server (client = UX, server = security).
- No client trust for the cap or the clock; ledger upsert/refill + cap check + swipe insert + the apply-intent outbox write run in **one Postgres transaction** to avoid races (two tabs spending the same last swipe). The BullMQ enqueue happens **after commit** via the outbox relay (00 §8.1) — never enqueue to Redis inside the Postgres txn (no dual-write hazard).
- Posting `url` opens with `rel="noopener noreferrer"` and `target="_blank"`; never render `FeedCard` free-text (the why-fit line) as raw HTML — render as text to prevent XSS.
- Explicit typed errors; user-facing copy never leaks internals.
