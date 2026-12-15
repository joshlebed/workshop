# Catalog ops runbook

The HighScore **catalog** (Add a game → untick "Friends only") is the one place a user-added game reaches
people outside the adder's friend graph. It shows the **official catalog** only: catalog registry
games plus the operator-reviewed `OFFICIAL_CATALOG_EXTRAS` in
`packages/shared/src/gameRegistry.ts`. Nothing reaches it without a human merge: that is the
content gate (App Review Guideline 1.2 applies here just like it does to scores and names).

**Rule: a catalog game always has a parser and a formatter** (operator decision, 2026-11-03).
A stranger who adds a game from the catalog should see their first paste read and rendered,
not stored unread as raw text.

The daily audit task does the work end to end: it researches every game that needs something,
writes the parser, formatter and registry changes, and hands the operator one short PR to
decide on. **The operator's job is to answer the "Decide" items and merge.** Merging is the
operator's confirmation for the commands the PR lists under "Run after merge", which the same
task then runs against prod.

## The daily task

The Niteshift automation **"HighScore catalog audit"** (daily 13:00 UTC) starts a task whose
prompt points here. This section is its contract. Work autonomously, never ask questions in
chat, never merge, never enable auto-merge.

**One PR, one task, always.** The audit's work lives on one branch, `ops/catalog-audit`, in at
most one open PR titled `ops: catalog audit <first day>…<last day>` (one day: `ops: catalog
audit <day>`). Each run continues it; the operator never has two audit PRs or two audit tasks
to read.

### 1. Take over

1. **Archive older runs.** `list_tasks` (repo `joshlebed/workshop`, `nameContains: "[Scheduled]
HighScore catalog audit"`, not archived). For every one that is not you: read its last
   message for anything unfinished (an install that failed, a question), carry that into this
   run, cancel its task actions (`list_task_actions` / `cancel_task_action` with its `taskId`),
   then `archive_tasks`.
2. **Find the open PR**: `gh pr list --state open --head ops/catalog-audit --json number,url`.
   - **Open:** `git fetch origin && git checkout -B ops/catalog-audit origin/ops/catalog-audit
&& git rebase origin/main`. Resolve conflicts (registry arrays: keep both sides, re-sort).
     Push with `git push --force-with-lease`. If the rebase cannot be resolved, close the PR with
     a one-line comment, start the branch fresh from `main`, and redo the still-valid work.
     Then `manage_pull_requests` `take_ownership` of it.
   - **None:** `git checkout -B ops/catalog-audit origin/main`.
3. **Read what the operator said.** Every PR comment, review comment and commit on the PR not
   written by an agent (`gh pr view <n> --comments`, `gh api repos/joshlebed/workshop/pulls/<n>/comments`,
   `git log origin/main..HEAD`). Each is an instruction: answers to "Decide" items, corrections,
   rejections. Keep the operator's commits. Act on each and reply once on the PR saying what you
   did (one line each).
4. **A PR the operator closed unmerged** since the last run (`gh pr list --state closed --head
ops/catalog-audit --limit 1`): read its comments. Anything they rejected goes into
   `DECLINED_CATALOG_GAMES` with their reason; never re-propose it without new evidence.

### 2. Audit

```bash
cd apps/backend
set -a; . ./.env; set +a   # the scripts read the backend config; DATABASE_URL is then pointed at prod
export DATABASE_URL="$(aws ssm get-parameter --name /workshop-prod/db/url --with-decryption --query Parameter.Value --output text)"
pnpm run -s ops:catalog-audit > /data/catalog-audit.md
pnpm run -s ops:catalog-audit -- --json > /data/catalog-audit.json
```

Both scripts open a read-only session. **Prod reads are allowed only through
`ops:catalog-audit`, `ops:catalog-research` and the `--dry` runs below; prod writes only after a
merge (step 7).**

### 3. Decide what needs work

Everything in the report needs work except what the open PR already handles unchanged:

| Report item                                | Work                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| Candidate (played, unlisted, not declined) | Research it (step 4): list it, or decline it, or alias it                       |
| Listed game needing attention              | Research it: fix its parser/formatter/title, or delist it                       |
| Stale extra                                | Remove it from `OFFICIAL_CATALOG_EXTRAS`                                        |
| Possible duplicate                         | Research both rows: alias + merge, or mark separate (`REVIEWED_SEPARATE_GAMES`) |

Research up to **12 games per run**, most players first; the rest are queued for the next run
and named in the PR. (The first runs work through the backlog; after that the daily load is the
few games added since.)

### 4. Research a game

The goal is to know the game well enough to read and show any score a player will paste. For
each game:

1. **What it is.** Open the URL with `agent-browser` (a minute at most). Read the rules or play
   a round. Decide: a real daily game? (Not a shop, a blank page, a personal site, a single
   share link, anything offensive or adult.) Which type (`GAME_CATEGORIES`: words, geography,
   trivia, puzzles, music & movies, sports, other)?
2. **What players paste.** `pnpm run -s ops:catalog-research -- --game=<normalized_url>` (read
   only; `--audit` does every game in the report). It prints the stored code, how scores were
   read, and the distinct share texts, unread and picked ones first. Find every shape: languages
   and number formats (`3,986`, `3 986`, `3.986`), win / loss / give-up variants, streak lines,
   a bare number pasted alone.
3. **The score.** Which number is the score (never a puzzle number or a date), higher or lower
   wins (`games.score_direction`), a time (store seconds; `score_unit`), and what a loss or a
   no-result share returns (`null`). Picked rows show what players believe the score is; when
   picks disagree with the game's own share, the share wins and the PR says so.
4. **The format.** What the board should show: the conventions in the header of
   `apps/backend/src/lib/gameCode/handwritten.ts` (drop the header, links and hashtags; keep the
   grid; keep a fraction or percentile only when it adds to the value).
5. **Write it** (outcome per game):
   - **List:** a parser in `lib/gameCode/handwrittenParsers.ts` (unless the stored parser already
     reads every sample right) with an example for every shape seen and `rejects` for texts that
     are not its score; a formatter in `lib/gameCode/handwritten.ts` with `expectedSummary` per
     example; an `OFFICIAL_CATALOG_EXTRAS` entry (title cleaned, category chosen), and its
     `UNLISTED_GAME_CATEGORIES` entry removed.
   - **Fix (listed game):** the same files; a registry game's formatter change goes in
     `builtin.ts` per `apps/backend/CLAUDE.md`.
   - **Decline:** a `DECLINED_CATALOG_GAMES` entry with a short reason, plus an
     `UNLISTED_GAME_CATEGORIES` entry if the type is known (so it groups right for friends).
   - **Duplicate:** a `GAME_URL_ALIASES` entry (`packages/shared/src/games.ts`); the merge
     command goes under "Run after merge".
   - **Needs the operator:** only when it is a judgment, not research (taste, policy, a game
     that is borderline content). It becomes a "Decide" item with your recommendation.
6. **Prove it against prod**, read-only: `pnpm run -s admin:game-code -- --game=<url>
--handwritten --dry` validates the new parser and formatter against every stored score and the
   examples. Stored scores that would read differently must each be a value that was wrong; list
   them in the evidence and plan `--accept-changes=<id>` under "Run after merge".

**Privacy.** Research output is real players' text: keep it in the transcript. Committed
examples and anything in the PR use `publicText` (links tokenized, @handles dropped), and you
read each one for names before committing it. Never a user id, email or display name.

### 5. Verify

`pnpm run typecheck && pnpm run lint && pnpm run test && pnpm run knip`. The registry and
hand-written code tests run every example in the real sandbox. Fix what breaks; don't edit a
test to accommodate an entry unless the test is wrong.

### 6. The PR

Commit (`Run-on: Niteshift` trailer), push, create the PR if none is open (ready for review),
and **rewrite the whole body every run** so it describes the PR as it stands, not today's diff.
Retitle it to the day range. The body is this template and nothing else: **at most ~25 lines
above the details blocks; one line per item; no prose paragraphs.**

```markdown
**Merging lists N games, fixes M, declines K. You decide 2 things.**

### Decide

1. Add a Sports type? **Rec: yes.** 4 games are sports; today they sit in Trivia/Other.
2. …

### Ships on merge

| Game                  | Change     | Type   | Score                      | Sample → read → shown                                    |
| --------------------- | ---------- | ------ | -------------------------- | -------------------------------------------------------- |
| Dimes `qbdimes.io`    | list       | Sports | passer rating, higher wins | `68.4 passer rating, 0 dimes` → 68.4 → `⚪⚪🟢🟢⚪ 68.4` |
| Plain `playplain.app` | fix parser | Trivia | metres, higher wins        | `3 986 m` → 3986 (was 3) → `🎯🎯🟧… 3,986 m`             |

### Run after merge (merging is your OK; I run these and report here)

- `admin:game-code --game=qbdimes.io --handwritten` (0 stored scores change)
- `admin:reread-scores --game=playplain.app --include-failed` (14 unread rows)

### Not shipping

- Declined (3): IntoBridge (a tournament link), … (reasons in `DECLINED_CATALOG_GAMES`)
- Queued for the next run (20): …

<details><summary>Evidence</summary>
Per game: page checked, share shapes seen (counts), dry-run result against prod.
</details>
<details><summary>Audit report</summary>
(/data/catalog-audit.md)
</details>
```

Rules: "Decide" is first and says "Nothing." when empty; every item there has a recommendation;
"Run after merge" lists exact commands (the flags in step 7 are implied) or "Nothing."; a sample
is `publicText`, shortened. End the body with the Niteshift footer.

Then register **one** task action on yourself (`register_task_action`, trigger
`github.pull_request.merged` with `repository: joshlebed/workshop` and the PR number, mode
`once`), whose follow-up says: "PR #<n> merged: run 'After merge' in docs/catalog-ops-runbook.md".

### 7. After merge

The merge action wakes the task. Merging confirmed exactly the commands under "Run after
merge", and nothing else. From an up-to-date `main` (`git checkout main && git pull`), with the
prod `DATABASE_URL` (and `apps/backend/.env` loaded, as in step 2), run each one **dry first,
then for real**, in this order:

1. Code: `pnpm run -s admin:game-code -- --game=<url> --handwritten --dry`, then without
   `--dry` plus `--by=joshlebed@gmail.com --note="catalog audit #<pr>"` (and the
   `--accept-changes=<id>` the dry run printed, only if the PR named it).
2. History: `admin:reread-scores --game=<url> --include-failed --public` (or
   `--include-read-by=<v>`), then `--apply --yes`; after a formatter change,
   `admin:reformat-scores --game=<url>`, then `--apply`.
3. Direction: `admin:game-direction --game=<url> --to=<asc|desc> --by=joshlebed@gmail.com`,
   then `--apply --note=…`.
4. Titles: `docker run --rm --network host postgres:17 psql "$DATABASE_URL" -v ON_ERROR_STOP=1
-c "UPDATE games SET title = '<clean>' WHERE normalized_url = '<url>'"`; it must say `UPDATE 1`.
5. Merges: `admin:merge-games --from=<x> --into=<y>`, then `--apply --by=… --note=…`.

Stop at the first unexpected result (a dry run that differs from what the PR said, a refusal)
and say so on the PR instead of forcing it. Then re-run `ops:catalog-audit` and post one PR
comment: each command and its outcome, and whether the games now show as healthy. Archive
yourself.

### 8. Finish

- **PR open:** final message = the PR URL, the "Decide" items, and the counts (listed, fixed,
  declined, queued). Don't archive.
- **Nothing to do** (no open PR, no work in step 3): one line with the counts, then
  `archive_tasks` on yourself as the very last action.
- **Anything failed or uncertain** (a script error, prod unreachable): say what and stop; don't
  archive.

## Game types for unlisted games

The "Friends play" view of Add a game shows every game a friend plays, listed or not, with a
type chip for each type. An unlisted game's type comes from `UNLISTED_GAME_CATEGORIES` in
`packages/shared/src/gameRegistry.ts` (normalized URL → category, reviewed against the game's
page); without an entry it lands in **Other**. An entry there never lists a game. The audit's
"Suggested type" uses that reviewed entry when there is one (`typeReviewed: true` in the JSON),
else a keyword guess. When a game is listed, its entry moves to `OFFICIAL_CATALOG_EXTRAS` (a test
forbids a URL in both).

## Declined games

`DECLINED_CATALOG_GAMES` (same file) holds games an audit researched and decided not to list,
each with a reason. The audit counts them and never proposes them again, so they stop being
daily noise. It is not a block: the game keeps working for whoever added it. Delete an entry to
have the next audit look again.

## Duplicate games

A game is stored under the address it was added from, path included, so one game can end up
under two addresses (`playplain.app` and `playplain.app/play`) with two separate boards. Players
on one never see the other's scores. A real variant (Geozee USA, Spotle Unshuffle, Redactle's
French edition) is a separate game and stays one (`REVIEWED_SEPARATE_GAMES`).

Fixing a duplicate is an alias in the PR and a merge after it:

1. **Stop new splits.** Add the extra address to `GAME_URL_ALIASES` in
   `packages/shared/src/games.ts`, pointing at the main address. If the extra address is in
   `OFFICIAL_CATALOG_EXTRAS`, `HANDWRITTEN_PARSERS` or `HANDWRITTEN_FORMATTERS`, move that entry
   to the main address in the same PR.
2. **Combine the rows** once that PR is deployed, dry run first:

   ```bash
   pnpm --filter @workshop/backend run admin:merge-games --from=playplain.app/play --into=playplain.app
   pnpm --filter @workshop/backend run admin:merge-games --from=playplain.app/play --into=playplain.app \
     --apply --by=<admin email> --note="<why>"
   ```

   Scores, My Games entries, reactions, pokes, list items and reports move to the main game, and
   the extra row is deleted. Where a player has a score for the same day on both, the main game's
   score is kept. If only the extra row has a parser, its parse and format code move too, and
   `admin:reread-scores --game=<main> --include-failed` (dry run first) can then read the main
   game's unread rows.

## Removing and blocking

Removing a game from the catalog is deleting its `OFFICIAL_CATALOG_EXTRAS` entry and merging.
Blocking a _person_ is `admin:eject` (`docs/moderation-runbook.md`), which also removes their
`user_games` rows. Titles: new rows get `cleanGameTitle` (`lib/gameCatalog.ts`), a heuristic, so
the audit flags what slips through (`tagline-title`) with the cleaned name.

## Refreshing recaps after a formatter fix

A formatter change only affects new posts. Old rows keep the stored `score_summary`. Boards and
challenge messages show that summary verbatim. The refresh rewrites display text only and never
moves a value, status, source, `code_version`, rank or streak. Agents run only the dry runs
against production, with a read-only connection. The operator runs every `--apply`.

1. **Install the formatter.** `admin:handwritten-formatters --game=<url>` is a dry run. It
   must say `ok against N stored scores`. A refusal means stop. The operator then adds
   `--apply --by=<admin email> --note="<PR>"`. Parse code is untouched.
2. **Preview history.** `admin:reformat-scores --game=<url>` is a dry run. It prints old → new
   summaries and a count. Every change should be the intended one.
3. **Apply.** The operator adds `--apply`. Each write is guarded on the row's text and old
   summary, so a re-post in between is skipped. A second dry run must report
   `0 summaries would change`.
4. **Legacy rows** (no `parse_status`) are not touched. Clients format those locally.

Run each command as `pnpm --filter @workshop/backend run <command> -- <flags>`. Rollback is
`admin:game-code --game=<url> --revert=<previous version>`, then steps 2 and 3.

**Pending: Newyorkcillion (`newyorkcillion.com`).** Owner: operator. Remove this paragraph after
the run. The recap now leads with points (`165 pts · top 52% · niche 52/100` plus the emoji row).
Run steps 1–3 with `--game=newyorkcillion.com` after the fix merges. On the local snapshot, step 1
passed against 3 stored scores, step 2 changed 3 summaries, and the second dry run changed 0.

## Running it by hand

```bash
export DATABASE_URL=…   # prod: SSM /workshop-prod/db/url; local: set -a; . apps/backend/.env; set +a
pnpm --filter @workshop/backend run ops:catalog-audit [-- --json]
pnpm --filter @workshop/backend run ops:catalog-research -- --game=<url> [--samples=15] | --audit
pnpm --filter @workshop/backend run admin:game-code -- --game=<url> --handwritten --dry
```

## Invariants (tested in `catalogAudit.test.ts`, `catalogResearch.test.ts`, `gameRegistry.test.ts`, `games.test.ts`)

- Popularity never lists a game: `GET /v1/games/catalog` filters by `isOfficiallyListed` only.
- The catalog response carries a platform-wide `playerCount` and **no user names**.
- A flagged (`objectionable-title`) candidate is excluded from the proposed extras block.
- A detection-only registry game (`catalog: false`, e.g. Heardle) is not listed.
- A candidate with no parser or no formatter is never in the proposed extras block.
- A declined game is never a candidate, and never also listed.
- Research output never carries a user id; `publicText` tokenizes links and drops @handles.
