# Feature: Confirmation Capture & End-of-Day Digest

> **Metadata**
> - **PRD mapping:** FR-22, FR-23, FR-24, FR-25, FR-26, FR-26a, FR-27 (PRD §6.6, §6.7); submission flow §7.4 step 6–7; scheduler §7.5; analytics §8; data model §7.3; legal L-6, L-7.
> - **Depends on:** `00-architecture.md` (shared contract: §4 `applications`/`responses`/`users(eod_cutoff_local, timezone, arm, status)`, §6 events `digest_sent`/`digest_opened`/`response_detected`, §7 env `EMAIL_PROVIDER_KEY`/`EMAIL_INBOUND_WEBHOOK_SECRET`/`APP_ALIAS_DOMAIN`); `15-feature-apply-engine.md` (writes `applications.gh_response_id` + `submitted_at` + `state=submitted` on the API 2xx — the primary confirmation this spec aggregates); `11-feature-auth-and-accounts.md` (sets `eod_cutoff_local`/`timezone` at signup, owns settings surface and account deletion → alias teardown coordination).
> - **Coordinates with:** `19-feature-legal-and-consent.md` (L-6 CAN-SPAM physical address + unsubscribe ledger; L-7 alias teardown on deletion / post-deletion inbound drop); `18-feature-analytics-lib.md` (event emission helper, A/B `arm` tagging, nudge A/B assignment).
> - **Wave:** Wave 2 (after `10` + `11` + `12`; runs alongside `15`).
> - **Status:** v0 (validation build).
> - **Surfaces:** `/server/src/workers/digest-cron.ts` (hourly scheduler), `/server/src/routes/email-inbound.ts` (provider webhook), `/server/src/routes/email-open.ts` (open pixel), `/server/src/services/digest`, `/server/src/services/confirmation-capture`, `/server/src/services/email` (shared outbound), `/server/migrations/*` (alias columns, idempotency table, unsubscribe column), settings UI in `/src/` (cutoff + nudge controls).

This spec owns **the two halves of "proof of application,"** the deliverable the whole v0 retention hypothesis (00 §1) is built to test:

1. **Confirmation capture** — turning a submitted application into durable, honest evidence. The Greenhouse API 2xx (already stored by spec `15` as `gh_response_id` + `submitted_at`) is the **primary** confirmation; employer emails captured via a per-user alias are the **secondary** `responses` signal.
2. **The end-of-day digest** — the daily artifact a user actually sees: "you applied to N jobs today," the list with confirmation state, the weekly running total, and one honest line about timelines.

This is the core product value being tested. If the digest does not feel like real, honest proof of progress, the retention hypothesis cannot be fairly evaluated — so the design bias here is **honesty over hype** at every line.

---

## Problem

The "burned new grad" (PRD §4) has already sent hundreds of applications into silence. v0's bet (00 §1) is that *daily proof of progress* — not callbacks — is enough to retain them for four weeks. That proof has to be (a) **real** (backed by an actual API acceptance, not a fabricated "submitted"), (b) **honest** (a 2xx from Greenhouse means *accepted by the API*, not *vetted or guaranteed read by a human* — 00 §3 establishes Greenhouse does not validate required fields server-side), and (c) **delivered reliably once per day** at a time that makes sense in the user's own timezone.

Two failure modes must be designed out:

1. **Over-promising.** If the digest implies a response is coming, or that more applications improve odds, it becomes a dark pattern (PRD FR-29) and the retention read is contaminated by false hope rather than genuine valued progress.
2. **Breaking the rare real callback.** The few employers who *do* reply must still reach the user. Per the 00 §5 invariant, the Greenhouse contact email is **always** `structured_json.email` (the user's real address), never the capture alias; confirmation capture is additive (BCC/alias or read-only inbox), never a replacement of the reply-to (FR-23, research Limitation 5).

A secondary problem is operational: a scheduler that runs hourly across many timezones must never send two digests for one user-day, and must survive provider send failures without double-sending.

---

## Scope

### In scope
- **Primary confirmation (FR-22):** treat the Greenhouse API 2xx (written by spec `15`) as the authoritative confirmation. This spec **reads** `applications.gh_response_id` + `submitted_at`; it renders confirmation state honestly (API-accepted ≠ quality-checked). No write to those columns here.
- **Confirmation capture pipeline (FR-23):** per-user receiving alias `user+{userId}@{APP_ALIAS_DOMAIN}` (default `apply.ourapp.com`), surfaced so the user can BCC/forward employer mail to it; optional user-connected read-only inbox is a stretch path (see Edge Cases / Out of scope). The user's **real** email remains the application contact address — alias is additive only.
- **Inbound parse (FR-23/FR-24):** an HTTP webhook **Postmark** calls on inbound mail to the alias domain. **Verify `EMAIL_INBOUND_WEBHOOK_SECRET` (the HTTP Basic credential embedded in the configured inbound URL) via a constant-time compare on every inbound request before processing.** Resolve the alias → `user_id`, match the mail to an `application`, classify it.
- **Response classification + storage (FR-24):** parse captured mail into `responses(application_id, kind ∈ confirmation|rejection|interview, detected_at, source)`. Emit `response_detected` (tagged with `arm`). This feeds the secondary "callback signal" metric (00 §6) — tracked, not targeted.
- **Hourly digest scheduler (FR-25, §7.5):** runs hourly, selects users whose `eod_cutoff_local` (in their `timezone`) just elapsed for today and who have not yet received today's digest, aggregates `applications WHERE state = submitted` for that user-local day, renders, sends via `EMAIL_PROVIDER_KEY`. Per 00 §5, the **user-day = the user's local calendar day** computed from `users.timezone`; `eod_cutoff_local` only controls *when the digest sends*, never *which day* a submission counts toward — so the digest counts match spec `17`'s history tab.
- **Idempotency (FR-25, §7.5):** exactly one digest per `(user_id, local_day)`, enforced by a persisted idempotency key (a `digest_sends` table), so re-running the hour, retries, and overlapping scheduler instances cannot double-send.
- **Digest content (FR-25):** count applied today, the list (company, title, confirmation state), running weekly total, and exactly **one** honest context line ("applications are in; responses typically take 1-3 weeks"). Emit `digest_sent`.
- **Open tracking (FR-25):** tracking pixel / open endpoint → emit `digest_opened` (feeds the ≥40% open-rate metric, 00 §6).
- **Zero-activity handling (FR-26):** on a user-day with zero `submitted` applications, either **suppress** the digest or send a **gentle re-engagement nudge** — A/B-configurable (assignment/flag owned by spec `18`; this spec consumes the flag and renders both variants).
- **Cutoff default (FR-26a):** consume `eod_cutoff_local` defaulted at signup from device timezone (or regional default) by spec `11`; expose a settings control to change cutoff time and nudge preference.
- **CAN-SPAM compliance (FR-27, L-6):** every outbound digest/nudge includes a working unsubscribe link and a physical mailing address (text + address sourced from spec `19`). Maintain an unsubscribe flag and honor it for **marketing-class** mail.
- **Transactional vs marketing classification:** define which mail is transactional (always sent) vs marketing (suppressible by unsubscribe) — see Technical Notes.
- **Deletion coordination (L-7):** on account deletion (owned by spec `11`/`19`), the alias is torn down; this spec's inbound webhook must **drop/bounce** mail arriving at a torn-down alias and never create `responses` rows or process it.

### Out of scope
- Writing `applications.gh_response_id`, `submitted_at`, or `state` — owned by spec `15` (apply-engine). This spec is a read-consumer of submission outcomes.
- The submission flow, retries, blocked/closed handling — spec `15`.
- The in-app "Applications" history tab and in-app response-rate figure (FR-28, FR-29) — owned by spec `17`. (This spec produces the `responses` rows that figure reads.)
- Setting `eod_cutoff_local`/`timezone` defaults at signup and the magic-link/account surface — spec `11`.
- The physical-address string, privacy-policy disclosure wording, consent versioning, and the deletion *trigger* — spec `19`. This spec consumes the address and reacts to deletion.
- A/B **assignment** logic for the nudge and `arm` assignment — spec `18`. This spec reads the resulting flag/arm.
- Full read-only inbox OAuth integration (Gmail/Outlook) beyond a stubbed connect affordance — deferred; alias-forwarding is the v0 primary path.
- Rich NLP classification of employer mail — v0 uses simple deterministic heuristics (keyword + sender) with a fallback `kind=confirmation`; sophisticated parsing is post-v0.

---

## UX Notes

### Digest email (the deliverable)
Plain, scannable, honest. One column, mobile-first (the audience is mobile-first per PRD §4).

- **Subject:** "You applied to {N} jobs today" (N > 0). For the nudge variant on zero days: "No applications today — your feed is waiting."
- **Header:** count headline ("You applied to {N} jobs today").
- **List:** one row per `submitted` application today — **Company · Title · confirmation state**. Confirmation state copy is honest:
  - "Submitted — confirmed by Greenhouse" when `gh_response_id` is present (the 2xx artifact). Honest framing: this means *received by the application API*, not *reviewed*. Tooltip/footnote: "Confirmed received. Employers review on their own timeline."
  - "Submitted" (without claiming employer confirmation) if for any reason `gh_response_id` is absent but state is `submitted`.
- **Weekly running total:** "{W} applications this week."
- **One honest context line (exactly one, never more):** "Your applications are in. Responses typically take 1-3 weeks — many never reply, and that's not on you." No language implying volume improves odds (FR-29).
- **Footer (CAN-SPAM, L-6):** unsubscribe link + physical mailing address. Plain text fallback included (multipart).
- **Open pixel:** 1×1 tracking image / link wrapper → `digest_opened`.
- Accessibility: semantic headings, meaningful alt text, sufficient contrast, real links (not image-only CTAs), readable without images enabled.

### Zero-activity day
- **Suppress variant:** no email sent. `digest_sent` is **not** emitted (nothing was sent).
- **Nudge variant (A/B):** a gentle, non-guilt-tripping re-engagement email ("Your feed refreshed — come swipe when you're ready"). Counts as marketing-class (suppressible by unsubscribe). Emits `digest_sent` with a `variant: 'nudge'` prop so analytics can separate it.

### Settings (cutoff + nudge)
- A settings panel control: **digest time** (time picker, user-local; defaults from `eod_cutoff_local` set by spec `11`) and **timezone** (read-only display of detected `timezone`, editable).
- **Nudge preference** toggle (where the user is permitted to opt the experience), and a clear **unsubscribe** affordance distinct from changing the time.
- Changing the cutoff takes effect from the next scheduler tick; it never retroactively re-sends a day already sent.

### Alias / capture affordance
- Show the user their capture alias (`user+{id}@apply.ourapp.com`) with a one-line explanation: "Forward or BCC employer replies here and we'll track responses for you — your real email still receives everything." Optional "connect inbox (read-only)" is a stubbed/secondary path in v0.

---

## Acceptance Criteria

- [ ] Given a user whose `eod_cutoff_local` (in their `timezone`) elapsed during the current hour and who has ≥1 `application` with `state=submitted` today, running the hourly scheduler sends exactly one digest and emits one `digest_sent` event tagged with the user's `arm`.
- [ ] **Idempotency:** running the hourly scheduler twice for the same user-day sends exactly one digest and creates exactly one `digest_sends(user_id, local_day)` row; the second run is a no-op.
- [ ] **Idempotency under concurrency:** two scheduler instances processing the same user in the same tick result in exactly one sent digest (idempotency key insert is atomic / unique-constrained).
- [ ] The digest count and list reflect **only** `applications WHERE state = submitted` for that user-local day; a `queued`, `blocked`, `skipped_closed`, or `failed` application in the same window does **not** appear in the count or list.
- [ ] The weekly running total equals the count of `submitted` applications for that user in the user-local week-to-date.
- [ ] Each list row shows Company, Title, and an honest confirmation state; rows with a present `gh_response_id` render "confirmed by Greenhouse (received, not reviewed)" framing and rows without it never claim employer confirmation.
- [ ] The digest contains exactly one honest context line and contains no copy stating or implying that applying to more jobs improves response odds.
- [ ] Every outbound digest and nudge contains a working unsubscribe link and a physical mailing address (CAN-SPAM / L-6).
- [ ] A user who has unsubscribed receives **no** marketing-class mail (digest + nudge), and the suppression is verifiable from the unsubscribe flag.
- [ ] On a zero-`submitted` day, the suppress variant sends nothing and emits no `digest_sent`; the nudge variant sends one nudge and emits `digest_sent` with props `{ digest_date, applied_count: 0, variant: 'nudge' }` (00 §8.1 — `applied_count` may be 0 for a nudge).
- [ ] Opening a sent digest (loading the pixel/open endpoint) emits exactly one `digest_opened` event per send, deduped by the 00 §8.1 key `digest_opened:{user_id}:{local_day}` (the `send_id` anchors the pixel to the user-day).
- [ ] An inbound webhook call whose `Authorization: Basic` header is missing or does not constant-time-match `EMAIL_INBOUND_WEBHOOK_SECRET` (the configured Postmark inbound Basic credential) is rejected (401) before any parsing and creates no `responses` row and no side effects.
- [ ] A valid inbound email matched to an application creates one `responses` row with the correct `kind` and emits one `response_detected` event tagged with `arm`.
- [ ] An inbound email that cannot be matched to any application is logged/quarantined and creates no `responses` row (no orphan/foreign-key violation).
- [ ] An inbound email addressed to an alias whose user account has been deleted (L-7) is dropped/bounced, creates no `responses` row, and triggers no further processing.
- [ ] The application's contact email sent to Greenhouse is **always** `structured_json.email` (the user's real address) and **never** the capture alias — per the 00 §5 invariant (FR-23). This is verifiable in `@swipr/shared`: the payload mapper's email field is sourced from `structured_json.email`, so confirmation capture can never replace reply-to with the alias.
- [ ] A provider send failure for one user re-queues/retries without sending a duplicate digest to that user (idempotency key is written **before or atomically with** a successful send, never on failure-then-success producing two).
- [ ] A user in a non-whole-hour or DST-shifting timezone receives their digest within the correct local hour window, and a DST "spring forward"/"fall back" day still produces exactly one digest.
- [ ] Changing the cutoff time in settings affects only future scheduler ticks and never re-sends or duplicates an already-sent day.

---

## Edge Cases

- **Unusual / fractional-offset timezone (e.g. UTC+5:30, UTC+12:45):** the hourly scheduler must compare each user's cutoff in *their* timezone, not assume whole-hour offsets. Selection logic: "users whose local clock has just crossed `eod_cutoff_local` since the last tick." A 30/45-minute offset still maps to exactly one hourly tick per day.
- **DST shift:** on "spring forward," a cutoff hour may not exist locally; on "fall back," it may occur twice. The per-user-day idempotency key (keyed on the user-local calendar date) guarantees exactly one digest regardless; the selection must key on local *date*, not on wall-clock equality.
- **Zero-activity day:** no `submitted` applications → suppress or nudge per A/B flag (FR-26). Suppress emits nothing; nudge emits `digest_sent{variant:'nudge'}`. Never send an empty "you applied to 0 jobs" digest in the suppress arm.
- **Application still `queued` at cutoff:** only `submitted` rows are counted/listed (§7.4 outcome). A right-swipe whose worker has not yet completed simply lands in tomorrow's digest if it submits after the cutoff — it is never counted early or double-counted.
- **Provider send failure (5xx / timeout):** retry with backoff. The idempotency key must be written in a way that a *failed* send does not mark the day as sent (otherwise a user silently loses a digest), but a *succeeded* send is recorded atomically so a retry of an already-succeeded send does not double-send. Use a send-attempt state (`pending → sent`) keyed by `(user_id, local_day)`.
- **Inbound email unmatchable to any application:** alias resolves to a valid user but the mail body/headers don't map to a known application (e.g. recruiter cold outreach, unrelated forward). Quarantine + log; do not fabricate a `responses` row. Optionally attach to the user with `application_id = null` is **not** allowed by the schema (`responses.application_id` is required) — so unmatched mail is dropped from `responses` and only logged.
- **Spoofed / replayed inbound webhook:** verify `EMAIL_INBOUND_WEBHOOK_SECRET` — for Postmark this is the HTTP Basic credential embedded in the inbound URL, constant-time-compared against the request's `Authorization: Basic` header (Postmark does not HMAC-sign inbound bodies). Reject unsigned/mismatched calls before any DB work. Treat the webhook as an untrusted boundary (global security rule): sanitize all parsed fields, never interpolate sender content into queries.
- **Deleted account, late inbound (L-7):** confirmation/rejection mail can arrive at the alias weeks after deletion. Alias is torn down on deletion; webhook must recognize a torn-down/unknown alias and drop/bounce without processing or storing. Coordinate the teardown timing with spec `11`/`19`.
- **Unsubscribe then transactional mail:** define classes (Technical Notes). The **digest and nudge are marketing-class** and fully suppressed by unsubscribe. Genuinely transactional mail (magic-link sign-in, account-deletion confirmation, security) is owned elsewhere (spec `11`/`19`) and is **not** governed by this unsubscribe flag. This spec sends no transactional mail.
- **Duplicate open events:** email clients (and prefetch proxies) may load the pixel multiple times. Dedupe `digest_opened` per send id so one open per digest is counted (and proxy prefetch does not inflate the ≥40% metric — accept this as a known noise source, documented).
- **User changes cutoff after today's digest already sent:** no re-send (idempotency by local day). Change applies tomorrow.
- **Misclassified employer mail:** v0 heuristics may mislabel a rejection as a confirmation. Acceptable for a secondary, untargeted metric (00 §6); record `source` so it's auditable, and prefer the honest default `kind=confirmation` only when classification is genuinely ambiguous and the mail is a receipt acknowledgement. Do not let `responses` quality block the digest (the digest's confirmation column is driven by `gh_response_id`, not by `responses`).

## Technical Notes

### Data model touchpoints (00 §4 is source of truth — additions below, reconcile there if they land)
- **Reads:** `applications(user_id, posting_id, state, gh_response_id, submitted_at)`, `postings(title, company_id)`, `companies(name)`, `users(eod_cutoff_local, timezone, arm, status)`.
- **Writes:** `responses(application_id, kind, detected_at, source)` and `events`.
- **Ratified in 00 §4 (per 00 §4 — no longer proposed):**
  - `digest_sends(user_id, local_day DATE, send_id, state ∈ pending|sent|suppressed, created_at, UNIQUE(user_id, local_day))` — the idempotency key + open-dedupe anchor (`send_id` is what the open pixel references). Per 00 §4 a `suppressed` zero-activity day still writes a row so it is not re-evaluated each hourly tick.
  - `users.unsubscribed_at` (CAN-SPAM digest suppression, FR-27/L-6) and `users.nudge_pref` (FR-26 preference) are columns on `users` per 00 §4. A per-user receiving alias remains derivable (`user+{id}@APP_ALIAS_DOMAIN`) so no alias column is required; if a connect-inbox path lands, add `users.capture_inbox_*` via a 00 §4 amendment.

### Scheduler (§7.5)
- Runs **hourly** (BullMQ repeatable job / cron in `/server/src/workers/digest-cron.ts`). For each tick:
  1. Select candidate users: `status` active, and the user-local clock has crossed `eod_cutoff_local` for a `local_day` that has no `digest_sends` row yet. Compute local day/time via the IANA `timezone` string (use a TZ-aware date lib; do not hand-roll offset math — DST/fractional offsets).
  2. For each candidate: atomically `INSERT INTO digest_sends(user_id, local_day, state='pending') ON CONFLICT DO NOTHING`. If no row was inserted, another worker owns it → skip (this is the concurrency guard).
  3. Aggregate `submitted` applications for the user-local day; decide suppress/nudge if zero per A/B flag.
  4. Render (multipart HTML + text), send via the email provider (`EMAIL_PROVIDER_KEY`).
  5. On success → update `digest_sends.state='sent'`, `sent_at=now`, emit `digest_sent`. On failure → leave `pending` (or mark a retry count) and re-queue; **never** mark `sent` on failure.
- Keep the per-user-day calendar boundary in the user's timezone, not UTC, so "today" matches what the user sees. This is the single 00 §5 user-day rule: a submission belongs to its local calendar day from `users.timezone`; the cutoff governs send time only. Spec `17` uses the same rule, so the email total and the in-app tab never disagree.

### Email service & classes
- Shared outbound sender in `/server/src/services/email` (also used by the nudge). **Provider pinned to Postmark** (one of the two 00 §2 options; chosen here because its inbound webhook auth mechanism is concrete and testable — see below). Resend is not used in v0.
- **Inbound-webhook auth mechanism (concrete, so the signature-verification AC is testable):** Postmark does not HMAC-sign inbound payloads; the documented mechanism is **HTTP Basic Auth credentials embedded in the configured inbound webhook URL** (`https://user:pass@host/server/src/routes/email-inbound`). We store that credential as `EMAIL_INBOUND_WEBHOOK_SECRET` (the `user:pass` pair), and the route **constant-time-compares the inbound request's `Authorization: Basic` header against it** before any parsing. Optionally restrict to Postmark's published inbound source IPs as defense-in-depth. Any request missing or mismatching the Basic credential is rejected 401 before DB work.
- **Classes:** `marketing` (digest, nudge — suppressed by `unsubscribed_at`) vs `transactional` (none in this spec; owned by `11`/`19`). The unsubscribe link in this spec's footer toggles `users.unsubscribed_at`; it never affects transactional mail.
- CAN-SPAM (L-6): physical address + unsubscribe in every send; honor unsubscribe promptly. Address string sourced from spec `19`.

### Inbound capture pipeline
- Postmark inbound webhook → `/server/src/routes/email-inbound.ts`. **Step 1: verify `EMAIL_INBOUND_WEBHOOK_SECRET`** (constant-time compare of the request's `Authorization: Basic` header against the configured Basic credential) before any parsing — untrusted boundary.
- Resolve recipient `user+{id}@APP_ALIAS_DOMAIN` → `user_id`; if user deleted/alias unknown → drop/bounce (L-7).
- Match to an `application` (heuristics: sender domain ↔ company, in-reply-to/thread headers, recent submissions for that user). On match → classify `kind` (confirmation|rejection|interview) via deterministic keyword/sender heuristics; on no match → log/quarantine, no `responses` row.
- Insert `responses(application_id, kind, detected_at, source='inbound_alias')`; emit `response_detected` (arm-tagged). Sanitize all parsed content; never store/echo raw HTML unsafely.

### Confirmation honesty (FR-22 / 00 §3)
- The digest's confirmation column is driven by the **primary** artifact `applications.gh_response_id` (the API 2xx id written by spec `15`), **not** by the secondary `responses` table. A 2xx means "accepted by the Greenhouse application API" — not field-validated or human-reviewed (00 §3). Copy must reflect exactly this; do not imply employer engagement from a 2xx.

### Analytics (00 §6)
- Emit canonical events only: `digest_sent`, `digest_opened`, `response_detected`. Every event carries `arm`. Props follow 00 §8.1: `digest_sent` carries `{ digest_date, applied_count, variant: 'digest'|'nudge' }` (`applied_count` **may be 0** for a nudge) so the open-rate (≥40%) and callback-signal metrics can be sliced. Dedupe keys per 00 §8.1: `digest_sent:{user_id}:{local_day}`, `digest_opened:{user_id}:{local_day}`, `response_detected:{application_id}:{kind}`. Use the spec `18` event helper (caller passes the dedupe key); do not invent event-name variants.

### Security & compliance checklist
- Inbound webhook signature verified (constant-time), all parsed fields sanitized, no SQL string-building from sender content (parameterized queries — global rule).
- Unsubscribe + physical address on every marketing send (L-6).
- Alias teardown + post-deletion inbound drop (L-7), coordinated with spec `11`/`19`.
- No secrets hardcoded; `EMAIL_PROVIDER_KEY`, `EMAIL_INBOUND_WEBHOOK_SECRET`, `APP_ALIAS_DOMAIN` from env (00 §7).
