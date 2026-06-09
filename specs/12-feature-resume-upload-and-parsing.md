# Feature: Resume Upload & Parsing → Versioned Structured Profile

> **Metadata**
> - **PRD mapping:** FR-4, FR-5, FR-6, FR-7, FR-7a (PRD §6.2). Emits events `resume_uploaded`, `profile_confirmed` (§6 analytics). Legal: L-4 (encrypt-at-rest, no-training LLM path, scoped PII), L-5 (truthful-only fields), L-3 consent carry-forward.
> - **Depends on:** `00-architecture.md` (the contract — §4 `profiles` table, §5 `structured_json` canonical fields + `@swipr/shared` zod schemas, §7 env). `11-feature-auth` (authenticated session — every endpoint here requires the httpOnly session cookie set after magic-link verification; `user_id` comes from the session, never the request body). `19-legal/consent` provides `consent_version` + the onboarding consent gate this spec records.
> - **Consumed by:** `13-ingest+match` (reads latest profile `skills`/titles for embeddings), `15-apply-engine` (maps a *snapshotted* profile version to the Greenhouse payload).
> - **Wave:** Wave 1 (parallel, after `00`; blocks Wave 2 spec `15`).
> - **Scope of this spec:** resume file upload + LLM parse into the canonical `structured_json`, a required confirm/edit step before first swipe, and the versioning rules that keep submitted applications immutable. It does **not** cover full resume *tailoring/rewriting* (out of v0 per `00` §9) — it only *extracts* what the resume already states.

---

## Problem

A new user (the "Burned New Grad", PRD §4) is mobile-first and exhausted by form-filling. v0's entire promise is that they never hand-fill an application again. That only works if, during onboarding, we turn their uploaded resume into one trustworthy structured object that the apply engine can map to a Greenhouse payload field-for-field.

Two hard constraints make this non-trivial:

1. **Trust.** The structured profile is submitted to real employers on the user's behalf. Wrong or fabricated data (e.g. an invented metric, a guessed work-authorization status) is a legal and reputational liability (L-5). The user must see and confirm the parsed result *before* the first swipe — this is also the activation gate (resume uploaded + ≥5 swipes, PRD §3).
2. **Immutability under change.** Users re-upload and edit resumes. A later edit must never silently mutate an application already submitted to an employer's ATS, which we cannot recall (L-7). The profile is therefore versioned, and every application is bound to the exact version it used.

This spec produces the single source of truth for form-filling and defines exactly how versions are minted and carried forward.

---

## Scope

### In scope
- Authenticated upload of a resume file (**PDF or DOCX, ≤ 10 MB**) — FR-4.
- Storing the **original file** in S3-compatible object storage, encrypted at rest; the storage key lives in `profiles.resume_file_key` — FR-4, FR-7, L-4.
- Parsing the file via the **Claude API** (no-training data path, L-4) into the canonical `structured_json` shape owned by `00` §5 — FR-5.
- Validating the LLM output against the `Profile` **zod schema from `@swipr/shared`** at the server boundary, with one bounded retry, then graceful fallback to manual entry.
- A **required** confirm + inline-edit screen (sectioned form) shown before the feed unlocks; the confirm CTA is the gate — FR-6.
- **Versioning** (FR-7a): minting a new `profiles` row on (re)upload or confirmed edit, binding applications to a `profile_version`, snapshotting the version into the `queued` apply payload at swipe time, and carrying forward `work_auth` + `consent_version`/`consent_at`.
- Emitting `resume_uploaded` and `profile_confirmed` (arm-tagged, §6).

### Out of scope (explicitly)
- **Resume tailoring / rewriting / cover-letter generation** — deferred (`00` §9). We extract bullets verbatim/lightly-normalized; we do not improve, re-score, or rephrase them against a target JD. The STAR/BAR + "truthful, no fabricated metrics" rules from the `resume-updating` skill are used **only** as the extraction quality bar (see Technical Notes), not to author new content.
- Free-text application answers and knockout-question answering at submit time — owned by `15` (FR-18/FR-19). This spec only *populates the fields* `15` reads.
- Matching/embeddings — owned by `13`.
- Account deletion / export purge of resume + profile — owned by `11`/`19` (FR-3, L-7). This spec must store data in a way that those can purge (key in `resume_file_key`, all PII inside `structured_json`).
- The consent **copy and version source** — owned by `19`; this spec only records the value onto the profile row.

---

## UX Notes

Onboarding flow position (PRD §5): `Sign in → [THIS: upload resume → parse → confirm/edit] → set filters → feed`. The feed is **locked** until a profile version is confirmed.

**1. Upload dropzone (state: empty)**
- Drag-and-drop zone + an explicit file-picker button (dropzone alone fails accessibility and mobile; the button is the primary affordance, keyboard-focusable, labelled "Upload your resume (PDF or DOCX, up to 10 MB)").
- Inline helper text states accepted types and the 10 MB cap *before* the user picks, so the cap is never a surprise.
- A short consent line (copy from `19`) with the "You authorize us to submit applications on your behalf…" statement; the user must check/accept before upload proceeds (L-3). The accepted `consent_version` + timestamp ride onto the resulting profile row.

**2. Parsing state (loading)**
- After a successful upload, show a determinate-feeling progress state ("Reading your resume…") — non-blocking, but the confirm screen cannot appear until parse resolves.
- This is two server phases the UI narrates as one: (a) file stored, (b) Claude parse. If (b) is slow, keep the spinner; do not time the user out before ~30s.

**3. Editable parsed-profile form (sectioned)**
- One section per `structured_json` group (`00` §5): **Contact** (name, email, phone, location), **Work authorization**, **Education[]**, **Experience[]** (each entry with its bullets), **Skills[]**, **Links[]**.
- Every field is inline-editable. Array sections support add / remove / reorder of entries and of bullets.
- Fields the LLM could not find are rendered **empty** (never pre-filled with a guess), with a subtle "Not found — add if relevant" hint. `work_auth` specifically defaults to an explicit **unselected** state and must be set by the user (it is a knockout field; a wrong default is dangerous, L-5).
- The user's session email (from `11`) is offered as a one-tap fill for the email field if parse missed it, but is not silently written.

**4. Confirm CTA (unlocks the feed)**
- Primary button "Confirm profile & start swiping" is the activation gate. It is disabled until the minimal required fields are present (see Acceptance Criteria) so we never unlock the feed with an unusable profile.
- On confirm: persist the profile version, emit `profile_confirmed`, route to filters/feed.

**Error surfaces:** corrupt/empty/oversize/password-protected files and parse failures each get a specific, plain-language message (see Edge Cases), each with a clear recovery action (re-upload, or "Enter details manually"). User-facing copy never leaks internals (parser stack traces, model errors) — global rule.

---

## Acceptance Criteria

**Upload & storage (FR-4, FR-7, L-4)**
- [ ] `POST /api/v1/profiles/upload` accepts `multipart/form-data` with a single file; rejects with `415` any MIME type other than `application/pdf` or `application/vnd.openxmlformats-officedocument.wordprocessingml.document` (DOCX).
- [ ] A file `> 10 MB` (measured server-side, not trusting client `Content-Length` alone) is rejected with `413` and a message naming the 10 MB limit; nothing is stored and no LLM call is made.
- [ ] On accepted upload, the original bytes are written to S3-compatible storage **encrypted at rest**, and the returned object key is stored in `profiles.resume_file_key`. The raw file is never written to Postgres.
- [ ] The endpoint requires an authenticated session (from `11`); `user_id` is taken from the session, never the request body. Unauthenticated requests get `401`.

**Parsing (FR-5, L-4)**
- [ ] Parsing calls the Claude API over a **no-training data path** (the configured `ANTHROPIC_API_KEY` / no-retention setting, `00` §7); this is asserted in code config, not left implicit.
- [ ] The parser returns an object that **validates against the `Profile` zod schema imported from `@swipr/shared`** before it is persisted or shown. The schema is not re-declared in this feature's code.
- [ ] Parsed output populates exactly the `00` §5 canonical fields: `name, email, phone, location, work_auth, education[], experience[] (bullets), skills[], links[]` — no extra top-level fields are invented.
- [ ] A field the LLM cannot find from the resume text is returned **absent/empty**, never fabricated. In particular, no experience bullet contains a metric not present in the source text (L-5 / `resume-updating` "truthful only").

**Confirm & edit (FR-6)**
- [ ] The feed route is inaccessible (server-enforced, not just UI-hidden) until the user has ≥1 profile version where the confirm step completed; attempting the feed before that returns a redirect/`409` to onboarding.
- [ ] The confirm CTA is disabled until minimal required fields are present: `name`, at least one contact channel (`email` **or** `phone`), and an explicit `work_auth` selection. (Other fields may be empty.)
- [ ] Inline edits to any field/section are reflected in the object that gets persisted on confirm.
- [ ] On successful confirm, a `profile_confirmed` event row is written, arm-tagged.

**Versioning (FR-7a) — the load-bearing criteria**
- [ ] The first confirmed profile is `profiles.version = 1` for that `user_id`.
- [ ] **Editing a confirmed profile and re-confirming creates `profiles.version = N+1` (a new row) and leaves every existing `applications` row with `profile_version = N` unchanged** (same `gh_response_id`, `submitted_at`, `state`).
- [ ] **Re-uploading a new resume file creates a new `profiles.version = N+1` row** with its own `resume_file_key`; prior versions and their `resume_file_key`s are retained (so submitted applications can still be traced to the file used).
- [ ] At swipe-right time, the apply path snapshots the **then-current** profile version number into the queued job payload; a profile edit that lands *after* the swipe but *before* the worker runs does **not** change the version that queued application uses (it still submits with the snapshotted `N`).
- [ ] An `applications` row's `profile_version` is set once at enqueue and is immutable thereafter; no code path updates it.
- [ ] On a new version, `work_auth` and `consent_version` + `consent_at` are **carried forward** from the prior version unless the user changes them in the edit (carry-forward rule defined in Technical Notes). A re-upload never silently drops a previously-recorded consent.

**Malformed-LLM resilience**
- [ ] If the LLM returns JSON that fails the `@swipr/shared` `Profile` zod parse, the server retries the parse call **once** (with a stricter, schema-pinned prompt); if it fails again, the user is routed to the manual-entry form pre-filled with whatever fields *did* validate, and a `resume_uploaded` event still fires (upload succeeded; parse degraded).

---

## Edge Cases

| Case | Handling |
|------|----------|
| **Corrupt / unreadable file** (fails to open as PDF/DOCX) | Detect on extraction; return `422` with "We couldn't read that file. Try re-saving and uploading again." No LLM call. Nothing persisted to `profiles`; orphan S3 object (if any) is cleaned up. |
| **Empty or scanned-image PDF (no extractable text layer)** | Text extraction yields ~0 chars. Do **not** send an empty body to the LLM. Surface "This PDF has no readable text (it may be a scan). Upload a text-based PDF/DOCX, or enter your details manually." Offer the manual-entry form. v0 does **not** do OCR (out of scope). |
| **Password-protected / encrypted file** | Extraction throws a decryption-required error. Surface "This file is password-protected. Remove the password and re-upload, or enter details manually." No LLM call. |
| **File > 10 MB** | Rejected at the boundary (`413`) before storage or parse, per Acceptance Criteria. Client also pre-checks size for fast feedback, but the server is authoritative. |
| **DOCX with tables / multi-column layout** | Extract text in reading order as best-effort; tables are flattened to text and handed to the LLM (which tolerates messy text better than a rigid parser). If extraction is plausible but the LLM result is sparse, the user fixes it on the confirm screen — the edit step is the safety net for messy layouts. |
| **LLM returns malformed / non-schema JSON** | Validate against `@swipr/shared` `Profile` zod schema → on failure, **one** retry with a schema-pinned prompt → on second failure, fall back to manual entry pre-filled with any partially-valid fields. Never persist an object that failed zod validation. |
| **LLM can't find a field** (e.g. no phone on resume) | Leave the field empty; never fabricate. `work_auth` stays explicitly unselected and blocks confirm until the user sets it. |
| **LLM hallucinates a metric in a bullet** | Mitigated by prompt (extract-don't-invent, per `resume-updating` "truthful only") and by the human confirm step. Bullets are presented editable so the user can correct/remove any inaccurate line before it becomes the source of truth. |
| **User edits then re-uploads (different resume)** | Re-upload always creates a fresh version `N+1` from the new file's parse. The user's prior manual edits are *not* merged into the new parse (a new file is a new source); the prior version row is retained intact for any applications bound to it. |
| **Re-parse / edit while an application is `queued`** | The queued application already snapshotted version `N` into its payload at swipe time; it submits with `N` regardless of the new `N+1`. Only swipes made *after* the new version is confirmed use `N+1`. Already-`submitted` applications are never touched (FR-7a). |
| **Duplicate / double upload (user clicks twice)** | Upload endpoint is idempotent per in-flight request; a second concurrent upload for the same user does not create two competing version rows — last confirmed wins, and only a *confirmed* edit/upload mints a version (an abandoned upload that is never confirmed does not pollute the version sequence). |
| **Account deletion arrives mid-onboarding** | Deletion (owned by `11`/`19`) purges all `profiles` rows for the user and their `resume_file_key` objects; this spec stores nothing outside those two places, so deletion is complete. |

---

## Technical Notes

**Endpoints (REST/JSON, `/api/v1/*`, session-cookie auth — `00` §5):**
- `POST /api/v1/profiles/upload` — `multipart/form-data`; validates type+size, stores file (returns `resume_file_key` internally), runs parse, returns the **draft** parsed `Profile` (not yet a persisted version) for the confirm screen, plus a `draft_id` to confirm against. Emits `resume_uploaded` on a successful store+parse (parse may be degraded; see fallback).
- `POST /api/v1/profiles/confirm` — body: the (possibly edited) `Profile` + `draft_id`. Server **re-validates against the `@swipr/shared` zod schema** (client validation is UX, server is security — global rule), then writes the new `profiles` row (mints `version`), emits `profile_confirmed`, unlocks the feed.
- `GET /api/v1/profiles/current` — returns the latest confirmed version for the user (consumed by `13`, and by the settings/edit UI).
- `POST /api/v1/profiles/edit` — loads the current version into the editable form; saving routes through the same `confirm` mint logic. (An edit is just a confirm whose draft seeds from the prior version, not from a new file.)

**Draft storage (`draft_id`, between upload and confirm):** the parsed-but-unconfirmed `Profile` is **not** yet a `profiles` version. It is held in a **short-TTL Redis draft keyed by `draft_id`** (`draft:{user_id}:{draft_id}` → the draft `Profile` JSON + `resume_file_key`, TTL ~30 min covering the confirm-screen session). The `draft_id` returned from `/profiles/upload` is opaque and scoped to the session's `user_id`; `/profiles/confirm` re-reads the draft by `(user_id, draft_id)`, re-validates against the `@swipr/shared` zod schema, and only **then** mints the persisted `profiles` row. An abandoned/expired draft never mints a version (consistent with the "only a confirmed action mints a version" rule), and the S3 original it referenced is garbage-collected on TTL expiry if no version claimed it.

**`structured_json` shape:** owned by `00` §5 and `@swipr/shared` (`Profile` type + zod schema). **Do not redefine it here.** This feature imports it for both the parse-validation step and the confirm-boundary validation.

**Versioning model (the contract this spec must honor):**
- `profiles(id, user_id, version, structured_json, resume_file_key, work_auth, consent_version, consent_at, created_at, is_active)` — `00` §4. `version` is a per-`user_id` monotonically increasing integer (`UNIQUE(user_id, version)`). The **"current" profile is the row where `is_active = true`** (enforced by 00 §4's `UNIQUE(user_id) WHERE is_active` partial index, which normally equals max version) — minting a new version flips the prior row's `is_active`→false and inserts the new row with `is_active=true` in the same transaction. New version rows are append-only; **no prior `profiles` row's content is ever UPDATEd in place** (only the `is_active` flag flips) — that immutability is what makes a submitted application's `profile_version` reference stable.
- **Minting a new version** happens on exactly two confirmed actions: (1) a confirmed edit, (2) a re-upload that is confirmed. Each computes `version = (SELECT COALESCE(MAX(version),0)+1 FROM profiles WHERE user_id = $me)` inside a transaction to avoid races (or relies on the `UNIQUE(user_id, version)` constraint + retry).
- **`work_auth`:** per 00 §4, the **top-level `profiles.work_auth` column is authoritative** for knockout filters (read by the apply worker and any SQL knockout filter); it is **mirrored** into `structured_json` to keep the profile self-contained. On confirm, write the same value to both so they never diverge (no split-brain — the column is the source of truth, the JSON copy is a mirror). On a new version, if the user did not change it, copy `work_auth` forward from the prior version; the user may override it on the edit form.
- **`consent_version` / `consent_at`:** this spec only **persists** the `consent_version`/`consent_at` it is *handed* (canonical source = spec `19`'s `CONSENT_VERSION`, captured at onboarding by spec `11`) and **carries the prior version's value forward verbatim** onto a new `profiles` row on a benign new version. It does **not** implement re-consent *policy*: whether a new `consent_version` requires re-consent, and whether new resume/profile content requires re-affirming truthfulness (L-5), is owned by `11`/`19` per 00 §8.1 — this spec applies the value those specs determine. A new version must never have `NULL` consent if a prior version had it — verbatim carry-forward guarantees consent is never lost across re-uploads/edits. (Revocation uses the dedicated `profiles.consent_revoked_at` column per 00 §8.1, not a sentinel here.)

**Application binding (interface with `15`, defined in `00` §4 / PRD §7.4):**
- `applications.profile_version` is written **once** at enqueue (swipe-right), snapshotting the then-current `version`. The queued BullMQ payload carries the snapshotted version so the worker loads exactly that `profiles` row by `(user_id, version)`. This spec's only obligation: never mutate a prior version row, so that snapshot stays valid.

**Parsing service (`/server/src/services/resume-parse.ts`):**
- Pipeline: (1) sniff/validate type+size → (2) store original to S3 (encrypted at rest) → (3) extract text (a PDF text extractor + a DOCX text extractor; detect no-text/encrypted/corrupt and short-circuit to the relevant edge case) → (4) call Claude with an **extraction-only** system prompt → (5) zod-validate → (6) return draft.
- **Model:** use the cheaper Claude tier for this structured-extraction call where quality allows (`00` §2 names `claude-haiku-4-5` for cheap calls; the parse can start there and escalate only if extraction quality is insufficient). Use the **no-training/no-retention data path** (L-4).
- **Prompt bar (from `resume-updating` SKILL, used as guardrails only):** instruct the model to **extract, not author** — copy experience bullets faithfully, normalize to STAR/BAR phrasing only where the source already supports it, and **never invent a metric**; if a number isn't in the text, omit it rather than guessing. This is the extraction quality bar; *tailoring a resume to a target role is out of scope* (`00` §9).
- **Determinism/cost:** low temperature for extraction; one retry budget on schema-validation failure (stricter, schema-pinned re-prompt) before falling back to manual entry.

**Security (global rules):**
- File type validated by content sniffing, not just extension/`Content-Type` (defense against a mislabelled upload).
- Resume bytes and all parsed PII live only in S3 (`resume_file_key`) and `profiles.structured_json` — both within the deletion/export surface owned by `11`/`19` (L-4, L-7).
- Resume content is sent to the LLM provider; this is disclosed in the privacy policy and uses the no-training path (L-4) — the consent line in onboarding (`19`) covers it.
- Typed, explicit errors; no swallowed catches; user-facing messages never leak parser/model internals.

**Env (already in `00` §7, no new vars required):** `ANTHROPIC_API_KEY` (parse), `S3_ENDPOINT/S3_BUCKET/S3_KEY/S3_SECRET` (encrypted original store), `DATABASE_URL` (`profiles`). If a distinct no-retention model identifier or endpoint is needed, document it in `00` §7 rather than hardcoding.

**Testing (Playwright, per the activation path):** verify happy path (upload → parse → edit a field → confirm → feed unlocks), and the load-bearing edge cases: oversize reject, scanned-image PDF fallback to manual entry, malformed-JSON retry→fallback, and the versioning invariant (confirm an edit, assert a new `version` row exists and a pre-existing `applications.profile_version` is unchanged).
