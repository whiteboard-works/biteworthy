# Delivery playbook

The recipe followed by the autonomous delivery loop (a `/loop 30m` task
running every 30 minutes) and any human picking up where it left off.

This document is the source of truth. The loop reads from it; humans read
from it. If the loop's behavior diverges from this file, the file wins.

## Operating principles

1. **PR per task.** One PR per item in `docs/roadmap.md`'s "Next up"
   queue. No artificial size cap — a thorough Phase 1.1 (controllers +
   routes + specs + factories + docs) lives in one PR. Don't split a
   coherent task across two PRs just to be small. *Don't* bundle
   unrelated work to be big.
2. **Tests are part of the task.** A PR without tests for the new
   behavior is incomplete. RSpec for the API, Vitest for filter-engine,
   Vitest/RTL for web, Jest/RTL for mobile.
3. **Review cycles are part of the task.** Every PR opened by the loop
   automatically requests `@codex review` and (when the loop is
   confident in the change) at least one self-review pass before
   marking ready-for-merge.
4. **CI must pass.** Never request human review on red. Never
   auto-merge on red.
5. **Trust review.** `.github/workflows/auto-merge.yml` enables GitHub
   auto-merge only after Codex has reviewed the current head SHA with no
   unresolved P0/P1 Codex threads (see §Auto-merge policy). The same
   decision is a commit status named `codex-gate` on that SHA, which
   branch protection on `master` must require (alongside the four CI
   checks). Open a draft to hold a PR; `ship merge` also waits for zero
   unresolved P1/P2 findings.
6. **Plan-first updates.** Before starting work, the loop syncs
   `docs/roadmap.md`'s "Next up" queue. Before merging, it ticks the
   completed item. Mid-task progress goes in `docs/status.md` (see
   §Status log).
7. **Ping when stuck.** Three failed CI runs in a row, an unaddressed
   human review comment that needs a judgement call, or any
   `[BLOCKED]` item promoted to next pauses the loop and pings
   `@shadoath` via a PR comment.
8. **Honest scope.** Don't pull next-phase work into a current-phase
   PR. Don't refactor adjacent code while fixing a bug. Don't add
   features the roadmap didn't ask for.
9. **Subplans for depth.** Each live plan has a subplan under
   `docs/plans/` that decomposes it into ordered tasks, gotchas, and
   acceptance criteria. The roadmap's "Next up" links into the
   relevant subplan. Completed subplans move to
   `docs/plans/archive/` once their phase ships (read-only history).

## The loop

Each tick runs this sequence top-to-bottom and stops at the first
applicable branch.

### 1. Read state

- `git fetch origin`
- Read `docs/status.md` to see what the previous tick left off doing.
- Identify the latest open PR authored by the loop (label
  `claude-cd` or branch matching `claude/*`).
- Pull its check status, review threads, merge state, and any new
  comments since last tick.

### 2. Branch on PR state

| State | Action |
|---|---|
| PR open, CI green, Codex has reviewed head, no unresolved P0/P1 Codex threads | Auto-merge is already enabled — GitHub will squash-merge as soon as branch protection allows. Continue to step 3 once merged. |
| PR open, waiting for Codex on the current head | Do nothing. Log "waiting for Codex." Auto-merge stays off. |
| PR open, CI green, has unresolved review threads | Read each thread. If small + clear, address and push. If ambiguous or architectural, post a question on the thread tagging `@shadoath` and pause. |
| PR open, CI red | Fetch the failing logs. If the cause is known and the fix is small, push it to the same branch. If unknown after one diagnosis attempt, post a status comment summarizing the failure, ping `@shadoath`, and pause. |
| PR open, CI pending | Do nothing. Log "waiting for CI." |
| PR open, conflicts with master | Rebase onto master. If conflicts are mechanical, resolve and force-push. If non-trivial, ping and pause. |
| No PR open, branch has commits | Open the PR as a draft (auto-merge does not arm drafts), do the self-review pass, mark it ready, request `@codex review`, then continue to step 3 once Codex has reviewed the head. |
| No PR open, working tree clean | Continue to step 3. |

### 3. Update the plan

- Tick the merged item in `docs/roadmap.md`.
- Append a status entry to `docs/status.md` (one line per tick:
  timestamp, what changed, what's next).
- If the merged work surfaced followup work, add it to the
  roadmap's "Discovered" section. **Don't silently expand the
  Next-up queue** — discovered items get a human review before
  they're picked up.

### 4. Pick the next item

- Read `docs/roadmap.md` "Next up" queue.
- Take the topmost unblocked item.
- Open the relevant subplan under `docs/plans/` (or `docs/plans/archive/`
  for a shipped phase) to confirm scope.
- Create a branch: `claude/<phase-slug>` from origin/master.

### 5. Do the work

- Implement the item per its subplan.
- Run local checks before pushing:
  - `pnpm typecheck`, `pnpm lint`, `pnpm test` (the relevant subset)
  - `bundle exec rspec` (the relevant subset)
- Commit with a conventional message (`feat(api): ...`,
  `fix(web): ...`, `docs: ...`, `chore(ci): ...`).
- Push the branch.

### 6. Open the PR

- Title: `<scope>: <imperative summary>` (matches the roadmap
  item).
- Body: `## Summary` with 1–3 bullets on the why (link the roadmap
  item) plus one "How this could fail" bullet; no test-plan section.
- Labels: `claude-cd` tags loop-authored PRs; it does not gate
  auto-merge (see §Auto-merge policy).
- Request `@codex review` immediately.
- Subscribe to PR activity for webhook events.
- Append to `docs/status.md`.
- **When a unit of user-visible work has fully landed, cut a release:**
  `pnpm bump --note "…"` (one note per user-facing change, plain
  language — the notes render verbatim on `/updates`) and ship the
  resulting `packages/version-history/src/history.json` change as the
  version-bump PR. Without this the footer/mobile version and the
  public changelog silently freeze while `status.md` advances.

### 7. End the tick

- The next tick (or webhook event) picks up state.

## Status log

`docs/status.md` is the loop's running log. One line per tick or
event, prepended (newest first). Format:

```
2026-04-29 14:32 — opened #123 phase-1.1-devise-jwt-login (+512/-3); requested codex
2026-04-29 14:31 — merged #122 delivery-framework; queue: phase-1.1
```

The log lets a human (or the next tick) reconstruct what happened
without scrolling GitHub. It's also where the loop posts mid-task
progress so a tick interrupted at the 28-minute mark leaves enough
breadcrumbs for the next tick to resume.

## Auto-merge policy

Auto-merge is enabled by `.github/workflows/auto-merge.yml` on a
**non-draft PR targeting `master`** only when Codex
(`chatgpt-codex-connector[bot]`) has reviewed the **current head SHA**
and there are no unresolved P0/P1 Codex review threads. Codex marks
severity with a `![P0 Badge]` / `![P1 Badge]` / `![P2 Badge]` in the
inline comment; P2 does not block. A clean pass is a `pull_request_review`
on that SHA and/or an issue comment containing "Didn't find any major
issues" for that SHA. GitHub stopped starting `pull_request_target`
workflows in public repos on 2026-12-02, so a new PR or a new push
(`synchronize`) is picked up by `auto-merge-kick.yml`, which runs on
`pull_request` and dispatches the gate for that PR. The workflow's `sweep`
job, scheduled every 10 minutes but run hours late by GitHub, covers fork
PRs and missed kicks. Codex does not review Dependabot PRs on its own, so
for a Dependabot major (no exemption) the gate posts `@codex review` once
per head. Until the gate runs, that head's required `codex-gate` is
missing, so the previous SHA's checks cannot merge the new commit.

**`codex-gate` commit status.** Every gate evaluation (opened / reopened /
synchronize / ready_for_review, review submitted, review comments, issue
comments, `workflow_dispatch`) POSTs a commit status named exactly
`codex-gate` on the PR's current head SHA: `pending` with the gate reason
when Codex has not reviewed the head, P0/P1 threads are unresolved, the
PR is a draft, or it is from a fork; `success` when `decideAutoMerge`
enables (including the Dependabot patch/minor exemption); `failure` only
for a definite "will not pass" case — waiting stays `pending`. Mark
`codex-gate` **required** in
[Settings → Branches → master](https://github.com/whiteboard-works/biteworthy/settings/branches)
alongside `typecheck · lint · test`, `rspec · brakeman · rubocop`,
`javascript-typescript`, and `ruby`. Because `pull_request_target` runs
the workflow from `master`, the status only starts appearing after that
workflow file is on `master` — add it to the rule then, not before, or
open PRs have no status to satisfy.

**Exemption:** Dependabot (`dependabot[bot]`) patch and minor version
bumps (`dependabot/fetch-metadata` `update-type` of
`version-update:semver-patch` or `version-update:semver-minor`) may
auto-merge without waiting for a Codex review. Majors still need Codex.
`fetch-metadata` only runs on `pull_request_target`; on `issue_comment`
and review events the gate loads the PR by number and reads the same
`update-type` from the Dependabot commit trailer so a comment cannot
strip the exemption.
**Docs-only exemption:** a PR whose every changed file is Markdown
(`*.md`) may also auto-merge without waiting for Codex, so small doc
fixes do not sit behind a review. The gate reads the file list from the
compare diff of the exact head SHA (a rename counts its old path too) and
waits for Codex if any file falls outside that set or the list cannot be
read in full (300 files or more). Markdown that steers agents or ships
code is not docs-only: `AGENTS*.md`, `CLAUDE*.md`, `GEMINI*.md` and
`SKILL.md` at any depth, `agent-docs/`, this playbook, any dot directory
(`.github/`, `.claude/`), `apps/api/` (any change there deploys the API)
and `_legacy/` (frozen). A docs-only PR can merge before Codex posts, so
a later Codex finding on it is a follow-up PR, not a block.
Unresolved Codex P0/P1 threads still block, including on those
exemptions, when they exist at evaluation time. Green CI is still required by branch protection.

This is not a branch-protection required-review rule (`codex-gate` is a
required *status*, not a required GitHub review). The `auto-merge-ok` /
`claude-cd` labels do not gate anything (dropped 2026-04-29). Base is
`master`, never `main`.

Once auto-merge is enabled, GitHub completes the squash-merge as
soon as required checks pass — including `codex-gate`. Branch protection
on master is what actually decides what "required" means.

If Codex is slow or silent, auto-merge stays off (fail closed). Comment
`@codex review` and wait; do not re-enable by hand to skip it. Resolving
a review thread does not itself start a workflow (Actions has no
`pull_request_review_thread` trigger); the next push, review, or inline
comment re-evaluates.

Hard rules the loop still enforces (refuse to open or merge a PR
that violates these):

- The PR description has a `## Summary` with a "How this could fail" bullet.
- No file under `apps/api/db/migrate/` is edited destructively (a
  new migration is fine; editing a previously-shipped migration is
  not).
- No file under `_legacy/` is modified.

The loop never bypasses CI, never force-pushes to master, never
deletes branches it didn't create.

The `auto-merge-ok` and `claude-cd` labels still exist for tagging
purposes but are no longer required to enable auto-merge.

## Stop conditions (ping `@shadoath`)

The loop pauses (no action, posts status, pings) when:

- Same CI failure 3 ticks in a row → human intervention requested.
- An open review thread contains `?` or starts with "should we" or
  "why" → treated as a question that needs a human answer.
- A roadmap item carries a `[BLOCKED]` prefix → skip; do not start.
- The next item requires secrets the loop doesn't have (Apple
  signing key, Anthropic API key in CI, etc.) → skip with a
  status comment.
- Diff size for a single PR exceeds 2,000 lines without a clear
  reason → pause and propose splitting.

How to ping: post a top-level PR comment that starts
`@shadoath` followed by a one-paragraph status. GitHub's default
notifications email this to the owner.

## Cadence

- **Default**: 30 minutes per tick.
- **Burst**: subscribed PR webhook events (CI completed, review
  submitted, comment posted) trigger an immediate handler outside
  the cadence.
- **Quiet hours**: none — the loop's state is small enough that a
  Sunday-morning tick is harmless.

## Cron prompt

The loop is started with:

```
/loop 30m Run one tick of the BiteWorthy delivery loop. Read
docs/delivery-playbook.md (procedure), docs/roadmap.md (queue),
and docs/status.md (last-tick state). State your read of the world
in one paragraph before acting. Stop when stuck per the playbook.
```

The procedure lives in this file so it can evolve via PR like any
other code. If the playbook changes mid-loop, the next tick picks
up the new version automatically.
