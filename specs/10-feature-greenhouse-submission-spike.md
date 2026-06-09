# Feature: Greenhouse Submission Spike (Phase 0 Hard Gate)

> **PRD mapping:** §9 L-1 (gating checkpoint), §10 Phase 0 (blocking spike), §11 Risks 1–2 (submission-endpoint validity + supply-vs-authorization), FR-17, §7.4 (submission flow).
> **Depends on:** `00-architecture.md` only (Greenhouse facts §3, data model §4, env contract §7). No code from other specs.
> **Blocks:** `15` (apply-engine) — must not be built until this spike returns a **GO** verdict; transitively gates `16` (digest). Informs `13` (ingest+match) by fixing the `companies.submit_authorized` set.
> **Implementation wave:** Wave 0 (front-loaded hard gate; runs in parallel with Wave 1 foundation work, ahead of Wave 2).

This is a **proof spike**, not a shippable feature. Its only product is a written **go/no-go verdict** plus a **verified request recipe** that spec `15` will implement. It deliberately uses hardcoded values and a throwaway script; nothing here becomes long-lived application code except the recipe document and the `submit_authorized` whitelist data.

---

## Problem

The single highest-leverage unknown in v0 is whether a third party (us, on a seeker's behalf) can actually submit a job application to a Greenhouse board it does not own, and whether doing so is permitted (PRD §9 L-1, §11 Risk 1). The entire apply architecture (`15`, and the product's core promise) is built on the assumption that this works. If it does not, the architecture is invalid and v0 must pivot its channel. Reading docs is insufficient — the PRD explicitly requires resolution by a **real test POST**, because the public Greenhouse Job Board API is read-oriented and the submit capability is intended for a board owner's own career site.

A second, equally fatal unknown sits right behind it (PRD §11 Risk 2): even if submission works, it only works for boards we hold an API key for. If that authorized set is too small to supply ≥ ~10 matched cards/day per targeted user (FR-11b), the retention beta cannot run regardless of engine quality. Both questions must be answered **before** any apply-engine work, with concrete artifacts, not optimism.

---

## Scope

### In scope
- A throwaway spike script that performs **one real application submission** against **one real authorized Greenhouse board**, end-to-end, and captures the confirmation artifact (the 2xx response `id` + timestamp per `00` §3).
- Resolving L-1 empirically: obtaining at least one board's Job Board API key via a legitimate path (partner company / explicit allowance), proving HTTP Basic auth (key as username, no password) actually authorizes a submit, and recording the terms-permission basis for it.
- Reading one job's application questions via the public ingest endpoint and producing a concrete **required-question → profile-field mapping** for the submitted job.
- Documenting the exact verified **request recipe**: URL shape, auth, content type, multipart field names (including the resume file part), and JSON body shape — precise enough for `15` to implement without re-discovery.
- Assembling the initial `companies.submit_authorized` whitelist: the set of boards we have working keys for, and defining how those keys are stored (env `GREENHOUSE_BOARD_KEYS`, per `00` §7).
- The **supply-vs-authorization reconciliation** (PRD Risk 2): produce an actual number for estimated matched cards/day/user from the authorized set, against the ≥ ~10 threshold, and a **GO / NO-GO** verdict.

### Out of scope
- Building the production apply worker, queue, retry/backoff, or BullMQ wiring (that is `15`).
- The free-text LLM drafting + user-approval flow (FR-18) — the spike submits a hand-authored answer; it only proves the channel, not the UX.
- Ingestion cron, matching, feed, dedupe (`13`/`14`).
- Any UI. The spike is a CLI/script run by an operator.
- Capturing inbound confirmation **emails** (FR-23/24) — the spike's confirmation is the API response only.
- Scaling the whitelist to the full 50–200 boards (FR-8). The spike establishes the **method** and the **initial seed set**; broad acquisition continues after GO.
- CAPTCHA / headless-browser handling — explicitly excluded per L-2; boards needing it are dropped, not solved.

---

## UX Notes

There is no end-user UX. The "user" is the operator running the spike. The operational flow:

1. Operator selects a candidate authorized board (one we have, or can legitimately obtain, a Job Board API key for) and one open posting on it.
2. Operator runs `pnpm spike:greenhouse-submit --board <token> --job <id>` (a throwaway script under `/server/scripts/spike/`, not shipped).
3. Script: `GET …/jobs/{id}?questions=true` → prints the required questions and the proposed field mapping for operator review.
4. Script submits with a fixed, hand-authored test profile + a sample resume PDF, using HTTP Basic auth with the board key.
5. Script prints: HTTP status, full response body, extracted confirmation `id` + timestamp, and writes them to `/specs/artifacts/greenhouse-spike-result.json`.
6. **Operator-side completeness gate:** because Greenhouse returns 2xx even when required fields are missing (`00` §3), the operator (and the script's own pre-POST check) must confirm every required field was actually populated. A 2xx with our own completeness check failing is **not** a success — it is a defect in the recipe.
7. States the operator will observe and must record: `submitted-confirmed` (2xx + completeness pass), `submitted-suspect` (2xx but completeness fail — treat as failure), `auth-rejected` (401/403 → key/permission problem), `closed` (404/closed posting), `captcha-required` (board excluded per L-2).

---

## Acceptance Criteria

- [ ] **A real submission is confirmed.** One application was POSTed to a real authorized Greenhouse board for a real open posting, returned a 2xx, and the response `id` + timestamp are stored in `/specs/artifacts/greenhouse-spike-result.json`.
- [ ] **The submission passes our own completeness check**, not just Greenhouse's 2xx: every required field/question for that posting was populated before POST and verified post-response (guards the "2xx but incomplete" trap in `00` §3).
- [ ] **L-1 is resolved empirically with a stated terms basis.** The spike record states (a) how the board key was obtained (partner / explicit allowance — name the path), and (b) that HTTP Basic auth with the key-as-username, no-password actually authorized the submit (per `00` §3), citing the observed 401/403-vs-2xx behavior with and without a valid key.
- [ ] **The request recipe is documented** to a copy-implementable level: exact method + URL template `POST https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs/{id}`, HTTP Basic auth scheme (username = board key, empty password), both content types observed (`multipart/form-data` for resume, `application/json` otherwise), the **multipart field names** used for each mapped field and for the resume file part, and the JSON body shape. Written to `/specs/artifacts/greenhouse-request-recipe.md`.
- [ ] **The required-question mapping is documented** for the submitted job: each required question from `GET …/jobs/{id}?questions=true` → the `structured_json` profile field (`00` §5) it maps to, plus any required question that mapped to **no** field (flagged as a would-be `blocked` reason for `15`).
- [ ] **The `submit_authorized` whitelist is defined.** A concrete list of `{board_token, company_name}` entries we hold working keys for is recorded (seeds `companies.submit_authorized = true`), and the **key-storage approach is specified** as env `GREENHOUSE_BOARD_KEYS` — a `board_token → api_key` map (per `00` §7), with no key hardcoded in the script or committed (loaded from env only).
- [ ] **Supply-vs-authorization reconciliation is done with a number.** Using the authorized boards' open postings (read via the public ingest endpoint) and the targeted user profile (PRD §4: new-grad SWE/data/product/ops at venture-backed cos), produce an **estimated matched cards/day/user** figure and compare it to the ≥ ~10 threshold (FR-11b / Risk 2).
- [ ] **A written GO / NO-GO verdict exists** in `/specs/artifacts/greenhouse-spike-verdict.md`, stating: submission proven (yes/no), authorized-supply sufficient (yes/no, with the number), and the recommendation — GO (proceed to `15`), or NO-GO (pivot channel per Risk 1 / expand authorized boards before any further build).
- [ ] **No secret is committed.** The board key(s) exist only in the operator's local `GREENHOUSE_BOARD_KEYS` env and never appear in the repo, the script, the artifacts, or logs (redacted in printed output).

---

## Edge Cases

- **Board key revoked or invalid** → submit returns 401/403. Handling: record as `auth-rejected`; that board is **not** added to `submit_authorized` (or removed if previously listed). This is the L-1 negative signal — distinguish "key wrong" from "channel impossible" by testing a second known-good key before concluding NO-GO.
- **Board uses CAPTCHA / human-verification on submit** → cannot be completed via the API path. Handling: **exclude the board from the whitelist** per L-2 (no solving). Record it as `captcha-required` and do not count its postings toward authorized supply.
- **Required question with no mappable profile field** (e.g. demographic, sponsorship, salary expectation, required assessment/document) → record the question in the mapping doc as an **unmappable required field**; in the spike, either choose a posting without it or hand-author a truthful answer for the one-off test, and flag it as a `blocked`-reason input for `15` (FR-19). Never fabricate a knockout answer.
- **Posting closed / 404 at submit time** → record as `closed`; do not count it as a submission attempt. Re-select an open posting. This previews FR-20a (`skipped_closed`) for `15`.
- **Greenhouse returns 2xx but our completeness check failed** → treat as **failure, not success** (`submitted-suspect`). The 2xx is not trustworthy on its own (`00` §3); the acceptance bar is 2xx **and** our completeness pass. Fix the payload/recipe and re-run before claiming the criterion met.
- **Only a handful of boards clear L-1** → submission may be proven but supply insufficient. Handling: the verdict separates the two questions; "submission works but supply < ~10/day/user" is a **conditional GO** that requires authorized-board expansion before the beta, or a NO-GO/pivot per Risk 1 — never silently proceed to `15`.
- **Rate limiting (429) during the read/probe** → respect a polite limiter even in the spike (`00` §3, FR-20b) so a probe run cannot get our IP blocked before the real build; back off on 429, do not hammer.

---

## Technical Notes

**Endpoints (binding, from `00` §3 — do not redefine):**
- Read questions to map (public, no auth): `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs/{id}?questions=true`.
- Submit (write): `POST https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs/{id}`, `multipart/form-data` when attaching the resume file, else `application/json`. **Auth: HTTP Basic, username = that board's Job Board API key, empty password.** A third party can submit only to boards it holds a key for — this *is* the `companies.submit_authorized` gate (L-1).

**Why a real POST and not docs:** `00` §3 establishes Greenhouse does **not** validate required fields server-side and returns 2xx even when fields are missing. Therefore (a) the docs cannot tell us whether a third-party key actually authorizes a submit — only an observed 401/403-vs-2xx can — and (b) completeness is **our** responsibility; the 2xx `id`/timestamp is merely the confirmation artifact (FR-22), not proof of a complete application.

**Spike payload (hand-authored, fixed):** a single hardcoded test `structured_json`-shaped profile (`00` §5 canonical fields: `name, email, phone, location, work_auth, education[], experience[], skills[], links[]`) plus a sample resume PDF. The profile's contact email should be a real address the operator controls so any employer confirmation can be observed manually (does not block the criterion). Map the canonical fields to whatever Greenhouse field names the `questions=true` response reveals for the chosen job — record those exact names in the recipe; they are the input `15` needs.

**Key storage (env contract, `00` §7):** keys live in `GREENHOUSE_BOARD_KEYS`, a `board_token → api_key` map, loaded from env at runtime. The spike script reads it from env; it must redact key values in any printed/logged output and must never write a key to the artifacts. The `submit_authorized` whitelist (the set of tokens with working keys) is the data product that seeds `companies.submit_authorized = true` for `13`/`15`.

**Supply reconciliation method:** for each authorized board, fetch open postings via the public list endpoint (`00` §3: `…/jobs?content=true`), filter to the targeted-role profile (PRD §4), estimate matchable cards/day/user, and compare to the ≥ ~10 threshold (FR-11b). This is a **go/no-go**, not tuning (Risk 2): record the actual number in the verdict.

**Deliverables (all under `/specs/artifacts/`, the only durable outputs):**
- `greenhouse-spike-result.json` — the confirmed submission's status, response body, `id`, timestamp, completeness-check result.
- `greenhouse-request-recipe.md` — the verified request recipe `15` implements (URL, auth, content types, multipart/JSON field names incl. resume part, required-question mapping).
- `greenhouse-spike-verdict.md` — the GO/NO-GO verdict: submission proven? authorized supply sufficient (with number)? recommendation.
- The `submit_authorized` seed list of `{board_token, company_name}` (in the verdict doc or a sibling JSON), feeding `companies` rows for `13`/`15`.

**Spike code location:** `/server/scripts/spike/greenhouse-submit.ts`, run via a `spike:greenhouse-submit` script — explicitly throwaway, not part of the shipped worker. `15` reimplements the recipe properly with queue, retry/backoff (FR-20), completeness validation (the `blocked` path, FR-19), and the FR-18 approval flow; it does **not** reuse this script.

**Gate semantics:** a **GO** verdict is the precondition recorded in `00` §8 for starting `15`. A **NO-GO** triggers Risk 1 (pivot the v0 channel) or an authorized-board-expansion effort before any apply-engine build — never proceed to `15` on a NO-GO.
