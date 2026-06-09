# Swipr v0 — Spec Suite

This folder is the buildable decomposition of **Swipr v0**, a web app where a user uploads a resume, swipes through matched real Greenhouse jobs, and has applications genuinely submitted on swipe-right. v0 exists for **one reason**: to test the **week-4 retention** hypothesis as cheaply and as legally cleanly as possible (Greenhouse-only, no payments, no multi-ATS, no browser agents).

**Source of truth:** the design-reviewed PRD `swipe-to-apply-jobs-v0-prd.md` + the legal/limitations research, both in the user's vault. These specs translate that PRD into parallel-ownable work for a **React + Vite web client + a Node/Fastify backend**.

## Read order

1. **[`00-architecture.md`](./00-architecture.md) — the shared contract. Read this first.** Stack, monorepo layout, the full Postgres data model, shared `@swipr/shared` types, the Greenhouse API facts every spec assumes, the analytics event taxonomy, success-metric targets, env/secrets, and the dependency graph. **Nothing else makes sense without it, and editing it ripples to every spec below.**
2. Your assigned feature spec (`10`–`19`). Each is self-contained: buildable from `00` + the spec alone, no need to read siblings.

## The specs

| # | Spec | Owns | Wave |
|---|------|------|------|
| 00 | [Architecture & shared contract](./00-architecture.md) | data model, types, stack, events, env, Greenhouse facts | — |
| 10 | [Greenhouse submission spike](./10-feature-greenhouse-submission-spike.md) | **Phase 0 hard gate** — prove a real submission; assemble `submit_authorized` boards | 0 |
| 11 | [Auth & accounts](./11-feature-auth-and-accounts.md) | magic-link/OAuth, sessions, account deletion cascade | 1 |
| 12 | [Resume upload & parsing](./12-feature-resume-upload-and-parsing.md) | upload, Claude parse, versioned structured profile | 1 |
| 13 | [Job ingestion & matching](./13-feature-job-ingestion-and-matching.md) | Greenhouse ingest cron, normalize, embeddings match, feed, dedupe, empty-feed | 1 |
| 14 | [Swipe deck & cap](./14-feature-swipe-deck-and-cap.md) | wire existing swipe UI to real feed, swipe persistence, cap ledger, paywall stub | 1 |
| 15 | [Auto-apply engine](./15-feature-auto-apply-engine.md) | BullMQ worker, completeness pre-validation, free-text approval, blocked/closed/retry | 2 |
| 16 | [Confirmation & EOD digest](./16-feature-confirmation-and-eod-digest.md) | confirmation capture (alias/inbound), daily digest, callback-signal responses | 2 |
| 17 | [Applications history & honesty](./17-feature-applications-history-and-honesty.md) | Applications tab, honest response-rate, anti-dark-pattern copy | 1 |
| 18 | [Analytics & retention](./18-feature-analytics-and-retention.md) | event lib, A/B arm assignment, W1–W4 retention dashboard, sample-size gate | 1 |
| 19 | [Legal compliance & consent](./19-feature-legal-compliance-and-consent.md) | consent gate, PII/GDPR, authorized-boards-only policy, L-7 deletion (cross-cutting) | 1 |

## Dependency graph & parallel waves

```
                 00 (contract — author/read first)
                       │
   10 greenhouse-spike  ◄── WAVE 0: hard gate, front-loaded. Run in parallel with Wave 1
   (real test submission)    foundation work, but 15 MUST NOT start until 10 succeeds.
                       │     If it fails, the apply architecture is invalid → channel pivot.
        ┌──────────────┼──────────── WAVE 1 (parallel, after 00) ────────────┐
        │  11 auth   12 resume   13 ingest+match   14 swipe+cap               │
        │  17 history   18 analytics-lib   19 legal/consent (cross-cutting)   │
        └──────────────┬───────────────────────────────────────────────────┘
                       │
        ┌──────────────┴──── WAVE 2 (after 10 + 11 + 12) ────┐
        │       15 apply-engine          16 digest            │
        └─────────────────────────────────────────────────────┘
```

**Notes for parallel implementers**
- **Author/freeze `00` first.** Every spec depends on its data model + types + event names. A change there is a coordinated change everywhere.
- **`10` is a go/no-go**, not a feature you can defer. It can invalidate `15`'s entire approach (PRD Risk 1). Build it first; don't build `15` until a real submission is confirmed.
- **`19` is cross-cutting:** its consent gate blocks the first submission in `15`; its PII/deletion contract is implemented by `11`, its CAN-SPAM rules by `16`.
- **`18` ships its event library early** so every other spec can emit events as it's built. The A/B `arm` assignment it owns is read by `14` and `15` to branch behavior (arm A = auto-apply, arm B = manual-link control).
- Wave-1 specs touch mostly disjoint tables/modules, so they parallelize cleanly. Coordinate only on shared types in `@swipr/shared` (add, don't redefine).

## Definition of done (v0, from PRD Appendix A)

- Phase 0 spike succeeded: a real application was submitted to an authorized Greenhouse board and confirmed.
- A new user can install → sign in → upload resume → reach a swipeable feed in < 5 minutes.
- A right-swipe on an open, authorized, non-duplicate role results in a genuinely submitted application with a stored confirmation; right-swipe→submitted ≥ 80%, engine reliability ≥ 95%, blocked-rate reported separately.
- No unreviewed AI free-text is ever submitted; duplicates never submitted twice; closed roles never falsely reported as submitted.
- Cap (5 + 3/day) and the empty-feed state behave correctly; the EOD digest sends with accurate counts and a correct local cutoff.
- All analytics events fire tagged by arm; the dashboard renders W1–W4 cohorts for arms A and B (and refuses an underpowered verdict).
- Legal checkpoints L-1…L-7 satisfied; consent captured with version + timestamp.

## Out of scope for v0 (deferred — PRD §12)

Multi-ATS Tier B/C (Lever/Workday/aggregators), in-session browser agents, CAPTCHA handling, payments/membership (paywall is a stub), Projects Pool, AI cover letters / tailored resumes, employer side, native mobile app.
