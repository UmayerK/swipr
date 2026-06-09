# Feature: Authentication & Accounts

> **Metadata**
> - **PRD mapping:** FR-1 (magic-link + optional Google OAuth), FR-2 (one profile per user, minimal PII), FR-3 (account deletion / purge), §9 L-3 (consent at onboarding), L-4 (PII handling — cross-ref), L-7 (orphaned data on deletion).
> - **Depends on:** `00-architecture.md` — data model §4 (`users`, `profiles`, `applications`, `swipes`, `responses`, `events`), API conventions §5 (`/api/v1/*`, httpOnly cookie session), env contract §7 (`SESSION_SECRET`, `MAGIC_LINK_SIGNING_KEY`, `GOOGLE_OAUTH_CLIENT_ID/SECRET`), analytics §6 (`sign_in`, `install`).
> - **Cross-refs:** spec `12` (resume + profile rows — writes `profiles`, including `consent_version`/`consent_at`); spec `18` (A/B `arm` assignment logic); spec `19` (legal/consent, PII, alias teardown — L-4 / L-7).
> - **Implementation wave:** Wave 1 (parallel, after 00). No dependency on the Greenhouse spike (`10`).
> - **Stack note:** React 18 + Vite + TypeScript **web** client (not React Native — supersedes PRD §7.1 mobile framing per 00 §2). Fastify + TypeScript backend. Shared zod schemas from `@swipr/shared`.

---

## Problem

A user must be able to create an account and authenticate with the lowest possible friction, because every dropped sign-in is a lost data point for the **W4 retention** hypothesis (00 §1). Passwords are friction and a breach liability for a validation build, so v0 is passwordless. The account is also the legal anchor: it is where **L-3 consent** is bound, where the single regulated **profile** hangs (FR-2, L-4), and the unit that **GDPR/CCPA deletion** (FR-3, L-7) must be able to fully purge. This spec owns the `users` row, the session, the identity/login surface, and the deletion cascade. It does **not** own resume storage or the `profiles` row contents — that is spec `12`.

## Scope

### In scope
- Email **magic-link** sign-in (passwordless): request endpoint, signed single-use short-TTL token, verify endpoint, session issuance (FR-1).
- Optional **Google OAuth** sign-in, including **account linking** to an existing magic-link `users` row by verified email (FR-1).
- Session management: httpOnly + Secure + SameSite cookie set after verification; `/api/v1/auth/me`; sign-out (00 §5, global security rule).
- Creation and lifecycle of the **`users`** row only (FR-2): `id, email, created_at, locale, timezone, eod_cutoff_local` seed, `arm` (reserved, assigned later by spec `18`), `status`.
- **One-profile-per-user** invariant enforcement at the data layer (FR-2) — the `users`↔`profiles` 1:1 constraint.
- Defining **when L-3 consent is captured** (at onboarding, gating first swipe) — this spec specifies the *moment and copy*; spec `12` *writes* `consent_version`/`consent_at` onto the `profiles` row (FR-2 / L-3).
- **Account deletion** (FR-3): the cascade across `users, profiles, applications, swipes, responses, events` + S3 resume objects, the orphaned-data handoff to spec `19` (alias teardown, L-7), and `status = deleted` tombstone.
- Sign-in / "check your email" / magic-link landing / account-settings deletion UX surfaces.
- Rate limiting + anti-enumeration on auth endpoints (global security rule).

### Out of scope (owned elsewhere or deferred)
- Resume upload, parsing, and the `profiles.structured_json` / `resume_file_key` contents → spec `12`.
- The **content/version of the consent text** as a legal artifact and the privacy-policy disclosures → spec `19` (this spec only triggers capture and stores the version string it is handed).
- The **A/B `arm` assignment algorithm** and activation detection → spec `18`. This spec only reserves the `users.arm` column and exposes the hook (arm stays `NULL` until activation).
- Passwords, MFA, SSO/SAML, email change flow, password reset (no passwords in v0).
- The actual alias mailbox teardown mechanics and inbound-mail drop → spec `19` (this spec *calls* the teardown hook on deletion).
- S3 client/encryption-at-rest configuration → owned by spec `12`; this spec only enumerates and deletes the keys it is given.

## UX Notes

**Surfaces** (React + Vite, mounted on the existing landing shell per 00 §2):

1. **Sign-in screen** — single email input + "Send magic link" button; an "or" divider and an optional **"Continue with Google"** button. No password field. Inline zod validation of email format (client UX only; server re-validates). One screen for both sign-up and sign-in (no separate register flow — identity is the email).
2. **"Check your email" state** — shown after a magic-link request **regardless of whether the email exists** (anti-enumeration). Copy: "If that address is valid, we've sent a sign-in link. It expires in 15 minutes." Includes a "Resend" affordance that is itself rate-limited and shows a cooldown.
3. **Magic-link landing** (`/auth/verify?token=…`) — a thin client route that POSTs the token to the verify endpoint, shows a brief loading state, then:
   - success → session cookie set, redirect to onboarding (new user) or feed (returning user);
   - expired/used/invalid → friendly error screen with a "Request a new link" button back to the sign-in screen (never reveals which failure mode).
4. **Google button** — standard OAuth redirect; on return, links-or-creates by verified email (see Edge Cases), sets the same session cookie, lands identically.
5. **Account settings → Delete account** — a clearly-labelled destructive action behind a confirmation modal. The modal states plainly (L-7 language): "This permanently deletes your profile, resume, and application history. **Applications already submitted to employers cannot be recalled**, and our copy of them is removed." Requires an explicit typed/checked confirmation. On confirm → progress state → signed-out + tombstone confirmation screen.

**States to cover for every surface:** loading, empty (no input), error (network/429/invalid), success. Onboarding (post-first-sign-in) presents the **L-3 consent checkbox** before the first swipe is allowed; the swipe UI must not be reachable until consent is recorded (the write itself is spec `12`).

## Acceptance Criteria

**Magic-link request (FR-1)**
- [ ] `POST /api/v1/auth/magic-link` with a syntactically valid email returns **`200`** with a generic body (e.g. `{ ok: true }`) **whether or not** a `users` row exists for that email — the response is byte-identical and same-latency for existing vs new emails (no user enumeration).
- [ ] A malformed email returns `400` with a typed validation error from the shared zod schema and does **not** send mail or create a row.
- [ ] The endpoint is rate-limited per-IP **and** per-email; exceeding the limit returns `429` with `Retry-After` and sends no mail.
- [ ] The issued token is **signed** with `MAGIC_LINK_SIGNING_KEY` (never a hardcoded literal), carries an expiry **≤ 15 minutes**, and is single-use (a server-side record marks it consumed).

**Magic-link verify (FR-1)**
- [ ] `POST /api/v1/auth/magic-link/verify` with a valid, unexpired, unconsumed token returns `200`, **creates the `users` row if absent** (else loads the existing one), and sets the session cookie.
- [ ] Reusing a consumed magic link returns **`401`** and does **not** create a session or a `users` row.
- [ ] An expired token returns **`401`** and creates no session.
- [ ] A token with a tampered/invalid signature returns **`401`** and creates no session.
- [ ] The verify endpoint is rate-limited; brute-forcing tokens triggers `429`.
- [ ] On first successful verify for an email, exactly one `users` row exists with `status = 'active'`, `arm = NULL`, and `created_at` set; `timezone`/`eod_cutoff_local` are seeded from the request (FR-26a default handled in spec `16`).

**Session (global security rule, 00 §5)**
- [ ] The session cookie is set with **`HttpOnly`, `Secure`, `SameSite=Lax`** flags and is signed/derived from `SESSION_SECRET` (not hardcoded); it is **not** readable from `document.cookie` in the browser.
- [ ] `GET /api/v1/auth/me` returns the current `users` row (minimal fields) when the cookie is valid, and `401` when it is missing/invalid/expired.
- [ ] `POST /api/v1/auth/logout` clears the session cookie and subsequent `/auth/me` returns `401`.
- [ ] Every protected `/api/v1/*` route rejects an unauthenticated request with `401` (auth middleware applied centrally).

**Google OAuth + linking (FR-1)**
- [ ] Completing Google OAuth with an email that already has a magic-link `users` row **links to and signs into that same row** (no second account is created); the 1:1 profile is preserved.
- [ ] Completing Google OAuth with a brand-new email creates exactly one `users` row, identical in shape to the magic-link path.
- [ ] Google sign-in only links on a **verified** email claim from Google; an unverified email claim is rejected.

**One profile per user (FR-2)**
- [ ] A database constraint guarantees **at most one `profiles` row per `user_id`** (1:1); an attempt to create a second active profile for a user is rejected at the data layer.
- [ ] The `users` row stores only minimal PII (`email`); resume/parsed PII lives on `profiles` (spec `12`), not on `users`.

**Consent timing (L-3)**
- [ ] First swipe is **blocked** until L-3 consent is recorded; the auth/onboarding flow exposes the consent gate before the swipe UI is reachable.
- [ ] At onboarding a `consent_version` (sourced from spec `19`'s canonical `CONSENT_VERSION` — this spec does **not** author or hardcode the string) plus a `consent_at` timestamp are captured and persisted onto the `profiles` row (the write itself is spec `12`). Any quoted copy here (e.g. "You authorize us to submit applications on your behalf using your profile.") is **illustrative only; canonical source = spec `19`**.

**Account deletion (FR-3, L-7)**
- [ ] `DELETE /api/v1/account` (authenticated, confirmed) **purges** the user's rows across `profiles, applications, swipes, responses, events` and the `users` row (or tombstones it — see Technical Notes), plus **all S3 resume objects** referenced by that user's profile versions.
- [ ] After deletion, `GET /api/v1/auth/me` returns `401`, the session is invalidated, and no API returns the user's resume, profile, or application data.
- [ ] Deletion invokes the spec `19` **alias-teardown hook** (L-7) so later inbound mail to `user+id@apply.ourapp.com` is dropped/bounced; post-deletion inbound mail is not processed.
- [ ] Deletion is **idempotent**: a repeated delete on an already-deleted user returns a success/`410`-style response without error and re-runs no destructive work.
- [ ] An application that is `queued` in the worker at deletion time is handled per the cascade rule (see Edge Cases) and never silently submitted using purged data after the purge completes. **Contract spec `15` must honor:** the apply worker re-checks the user's account `status` (`status='deleted'`) immediately before any Greenhouse POST and aborts if deleted (00 §8.1 — apply-gating lives in the worker). The local cascade (this spec) is the enforcement; that worker re-check is the precondition that makes the guarantee traceable.

**Analytics (00 §6)**
- [ ] A successful sign-in (either method) emits a `sign_in` event; the first-ever sign-in for an email emits `install` then `sign_in`. Events carry `arm` (may be `NULL` pre-activation per 00 §6 — recorded as such until spec `18` assigns it).

## Edge Cases

- **Expired or reused magic link** → verify returns `401`, no session, no row mutation; landing screen offers "Request a new link". Token-store record stays marked consumed/expired so replay can never succeed.
- **Same email signs in from two devices** → each device requests its own token; tokens are independent and single-use. Both can hold valid sessions concurrently (sessions are independent cookies); consuming one token does not invalidate the other device's already-issued session. No "one active session" restriction in v0.
- **Two magic-link requests in flight, older link clicked second** → the most-recently-issued unconsumed token is valid until its own TTL; an older link still works only if unexpired and unconsumed. Both are single-use; whichever is verified first consumes itself. (We do **not** auto-invalidate prior tokens, to avoid a "link stopped working" support flood — but each remains short-TTL.)
- **Google email already used via magic link (linking)** → match on **verified** email; attach the Google identity to the existing `users` row and sign in. Never create a duplicate account or a second profile. If the Google email is **unverified**, reject and fall back to the magic-link path.
- **Deletion while an application is `queued` in the worker** → on delete, mark the user `status = 'deleted'` first, then enqueue cancellation of in-flight `apply` jobs; the apply worker checks user `status` before POSTing and **aborts** if deleted. If a job is mid-POST (already submitted to Greenhouse) it cannot be recalled (L-7) — record/skip it and let the cascade remove our local rows; the employer-side submission persists by disclosure.
- **Deletion request, then a confirmation/response email arrives at the alias later** → alias teardown (spec `19`, L-7) drops/bounces it; the inbound webhook must no-op for a user whose `status = 'deleted'` (or whose alias is torn down), writing no `responses` row.
- **Magic link requested for an email that later gets deleted, then the old link is clicked** → verify finds no active user / a deleted tombstone and returns `401`; it must **not** resurrect a deleted account.
- **Token brute-force / enumeration probing** → rate limit + signed tokens + generic responses; `/auth/me` and verify never disclose whether an email exists.
- **Clock skew on TTL** → TTL is validated server-side against server time only; client-supplied timestamps are never trusted.

## Technical Notes

**Endpoints** (`/api/v1`, REST/JSON, shared zod validation at every boundary — 00 §5):
- `POST /auth/magic-link` `{ email }` → `200 { ok: true }` (generic).
- `POST /auth/magic-link/verify` `{ token }` → sets cookie, `200 { user }`.
- `GET /auth/google` (redirect) / `GET /auth/google/callback` → links-or-creates, sets cookie.
- `GET /auth/me` → `{ user }` | `401`.
- `POST /auth/logout` → clears cookie.
- `DELETE /account` → cascade delete (authenticated + confirmation token in body).

**Magic-link token design:** Generate a high-entropy random token id; store a row `{ token_id, user_email, expires_at, consumed_at }` (or HMAC the id with `MAGIC_LINK_SIGNING_KEY` so a leaked DB row alone can't mint links). The emailed link is `${APP_BASE_URL}/auth/verify?token=…`. Verify = signature check → not expired → `consumed_at IS NULL` → atomically set `consumed_at` (single `UPDATE … WHERE consumed_at IS NULL RETURNING …` to make consumption race-safe). TTL ≤ 15 min. Do **not** encode PII in the token payload beyond an opaque id.

**Session:** Server-side or stateless signed session keyed off `SESSION_SECRET`. Cookie flags `HttpOnly; Secure; SameSite=Lax; Path=/`. Centralized Fastify `preHandler` auth hook protects all non-auth `/api/v1/*` routes. On logout/delete, clear the cookie and (if server-side) revoke the session record.

**Data layer (references 00 §4 — does not redefine):**
- `users.arm` reserved here, left `NULL` until spec `18` assigns at activation (after resume upload + first swipes per the activation metric, 00 §6). Expose an internal `assignArm(userId)` seam that spec `18` implements; do not put arm logic here.
- Enforce **1:1 `users`↔`profiles`** via the partial unique index defined in 00 §4 — `UNIQUE(user_id) WHERE is_active` on the `profiles.is_active` column (do **not** invent a separate mechanism here; `is_active` is owned by the 00 contract). Note: `profiles` are versioned per FR-7a — "one profile" means one logical profile per user; exactly one row per `user_id` is active at a time (editing flips the prior row's `is_active`→false), not multiple users.
- `users.status ∈ active | deleted`. Deletion sets `deleted` and runs the cascade.

**Deletion cascade (FR-3, L-7) — order matters:**
1. Authenticate + verify confirmation; set `users.status = 'deleted'` (stops the worker from acting on this user).
2. Enqueue cancellation of in-flight `apply` jobs; worker aborts on `status = 'deleted'` before any Greenhouse POST.
3. Invoke spec `19` **alias-teardown** hook (drop/bounce future inbound; inbound webhook no-ops for deleted users) — L-7.
4. Delete S3 resume objects for all of the user's `profiles.resume_file_key` versions (keys obtained from spec `12`'s storage layer; this spec enumerates + deletes, encryption config is spec `12`).
5. Delete dependent DB rows: `responses` (via `applications`), `applications`, `swipes`, `events`, `profiles`. Use FK `ON DELETE CASCADE` where the 00 model allows, or an explicit transactional purge in dependency order.
6. Either hard-delete the `users` row **or** retain a minimal **tombstone** (`id`, `status='deleted'`, `deleted_at`, no PII — `email` nulled/hashed) so replayed magic links and late inbound mail resolve to "gone" rather than resurrecting an account. v0 recommendation: **tombstone** (keeps L-7 idempotency and prevents account resurrection) — confirm final choice with spec `19`.
7. Whole operation wrapped so it is **idempotent** and safe to retry; partial failures are logged with typed errors (no swallowed catches — global rule).

**Security must-haves (global rules + 00 §7):**
- Rate-limit `POST /auth/magic-link` and `/auth/magic-link/verify` (per-IP and per-email) — `429` + `Retry-After`.
- Tokens single-use, signed, short-TTL; consumption is atomic/race-safe.
- **No user enumeration**: identical responses + timing for existing vs unknown emails; generic verify errors.
- All secrets from env, never hardcoded: `SESSION_SECRET`, `MAGIC_LINK_SIGNING_KEY`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` (00 §7). Missing required secret = startup failure, not a silent default.
- Server-side email + token validation regardless of client checks (client zod is UX only).
- Resume/PII access scoping and no-training LLM path are spec `12`/`19` concerns (L-4) — out of this spec, cross-referenced.

**Shared types:** Add `MagicLinkRequest`, `MagicLinkVerify`, and a minimal `SessionUser` (subset of `users`) zod schema to `@swipr/shared`, consumed by client and server (do not define locally — 00 §5).
