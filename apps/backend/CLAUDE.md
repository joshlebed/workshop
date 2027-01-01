# apps/backend — coding agent guide

Hono app. Runs both as a Lambda handler (`src/lambda.ts`) and a local Node server
(`src/server.ts`); shared routes in `src/app.ts`.

## Adding a route

1. Handler at `src/routes/<area>.ts`.
2. Mount in `src/app.ts` (`app.route("/area", areaRoutes)`).
3. If auth is required, put `app.use("*", requireAuth)` at the top of the sub-router
   (see `routes/v1/inbox.ts`) — **only if the router is mounted under its own prefix**.
   A router mounted at bare `/v1` (`moderationRoutes`, `publicListRoutes`, `webhookRoutes`,
   `inviteRoutes`) shares that prefix with every router registered after it, so a blanket
   `use("*", requireAuth)` there 401s the anonymous crawler routes too (share-link previews,
   `/v1/game-share/:token`, webhooks). Attach `requireAuth` per route on `/v1` routers;
   `app.test.ts` ("anonymous /v1 routes") pins this.
4. If request/response types are shared with the client, add them to
   `packages/shared/src/types.ts`.
5. Add a vitest beside the file if the logic is non-trivial. Get a migrated database from
   `src/test/createTestDb.ts` and signed-in headers from `src/test/authHeaders.ts`.
   `scripts/check-architecture.mjs` rejects a hand-built PGlite.

## Adding a table

From this directory:

```bash
pnpm run db:generate --name=descriptive_name   # always pass --name; no "--" (drizzle-kit rejects it)
pnpm run db:migrate                                # apply locally
```

Commit the SQL file **and** the `drizzle/meta/` snapshot **and** `_journal.json`.
Migrations run automatically in CI on merge to `main` (`deploy-backend.yml` → `migrate`).

## Managed device sessions

`auth_sessions` owns refresh rotation and device revocation. Managed access tokens carry `sessionId`
and last one hour; refreshes rotate a deterministic HMAC credential, extend the 180-day idle window,
and stop at the one-year absolute expiry. A previous version is accepted for 10 seconds to absorb
parallel tabs/requests, **and at any time while the current version's access token has never been
seen on a request** (`auth_sessions.last_used_refresh_version`, recorded once per rotation by
`isSessionRevoked` from the `sessionVersion` JWT claim) — that is the lost-response case: the
rotation committed but the client was backgrounded/killed before the reply arrived, so its retry
with the old token gets the current credential re-issued (`reissued: true`, logged at info as
`refresh credential re-issued after lost rotation response`). Only when the newer credential has
actually been used does an older one count as replay: the row is revoked and `#workshop-admin` gets
a 🚩 `refresh_replay_revoked` ping naming the user, and that user has to sign in again. Before this, every lost refresh response (one lone `POST /v1/auth/refresh 200` with no
follow-up requests, then a 401 minutes later) forced a re-login. Never store a raw refresh token. Browser callers
are identified by `Origin` (with the platform header as a compatibility fallback), receive the token
only as an HttpOnly cookie, and reach the API through the Pages `/api/*` proxy. Preserve the
`X-Workshop-Session-Version: 2` negotiation and legacy sign-in path: removing it logs out older native
builds that cannot consume refresh credentials. `/v1/auth/session` upgrades a valid legacy token;
managed access tokens must never be allowed to mint a replacement refresh session.

## Installed-client contracts (`src/legacyClients/`)

`highscore-1.3.test.ts` replays what HighScore 1.3.0 and 1.3.1 send, from the
OTA JS at e9b0e2b, through the real app on PGlite. It covers refresh rotation,
score posts, invites, play links, pokes and blocks. Its schemas in
`highscore-1.3.ts` are copied from that commit, not imported from
`@workshop/shared`. A failure there means an installed binary breaks. Keep the
change compatible, for example with optional new fields and lenient parsing.
Change the pinned shape only after those binaries stop being supported. Add a
new pair of files for the next release that freezes its own JS.

## Postgres pool: `postgres({ max: 1 })`

Correct for Lambda — each container has its own client. Don't raise it.

postgres-js's type lookup is off (`fetch_types: false`), because it cost 8.6 KB and a round trip
on every connection. `ARRAY_TYPES` in `db/client.ts` names the array types we read instead. Raw SQL
that returns another one (`integer[]`) needs it added there, or it arrives as a string.

## Database connects: wrap the first DB touch in `withDbRetry`

A connection attempt can fail or time out, and postgres-js then rejects with
`CONNECT_TIMEOUT`. On Neon, which slept when idle, that surfaced as a burst of
10s-then-500 reads (the desktop app showed the logged-in shell but no data). The fix is
`withDbRetry` (`src/db/retry.ts`): it retries **transient connection-establishment
errors only** (never constraint/query errors) with bounded exponential backoff +
jitter, capped well under the 15s Lambda timeout. `connect_timeout` in
`client.ts` was lowered to 5s so a second attempt fits the budget — keep the two
in sync (`attemptCostMs`). Because the first successful connect warms the pooled
connection for the rest of the request, you only need to wrap the **first** DB
op on a path: authenticated routes are already covered (the `requireAuth`
session check in `lib/sessionRevocation.ts`); **new unauthenticated DB endpoints
must wrap their opening query themselves** (see the public list-preview handlers
in `routes/v1/lists.ts`). It's transparent on success, so wrapping is free on the
warm path.

## Logger: pass full errors, not strings

```ts
logger.error("failed to x", { error }); // good — keeps the stack
logger.error("failed to x", { error: error.message }); // bad — loses the stack
```

Source: `src/lib/logger.ts`.

## `JSON.parse` and `Response.json()` return `unknown`

ts-reset is enabled repo-wide. Validate with zod (see `src/lib/session.ts`) or a type
guard. Don't blind-cast.

## Score parsing is spec-driven via the shared game registry

Per-game knowledge (identify patterns, share-text patterns, the parser, direction, display
formatter) lives in ONE place: `packages/shared/src/gameRegistry.ts` (`GAME_REGISTRY`).
Parsers are declarative **ScoreSpecs** (`packages/shared/src/scoreParsing.ts`) — small JSON
rules (`capture`, `count`, `countLines`, `duration`, `tokenPosition`, `wordMap`,
first-match-wins) interpreted identically on backend and client. To add a game: one registry
entry + a seed migration row (follow 0032's ON CONFLICT DO UPDATE shape so a pre-existing
unknown row gets claimed); `games.test.ts` enforces the seed sync against
`CATALOG_GAME_DEFINITIONS`. Never extend per-game code — add a spec primitive to the
interpreter if a share shape doesn't fit.

**Identify a URL with `identifyGameByUrl`, never `identifyGame`.** Registry entries carry two
pattern lists: `identifyPatterns` (bare names like `\bwordle\b`, for titles / siteName /
share text) and `identifyUrlPatterns` (host/path). `findOrCreateGame` uses the URL-only
matcher because the loose names claim third-party hosts — `wordle.louan.me` is Le Mot, not
NYT Wordle, and before this split "Play Le Mot" opened Wordle (every add collapsed onto the
Wordle row). `identifyGame` still runs both lists for mixed title+URL input.

Parser resolution at post time (`lib/gameCatalog.ts`): registry spec by `games.game_key` →
user-taught `games.score_spec` jsonb (written by `PUT /v1/games/:id/score-spec`, the
tap-the-score teach flow — server re-runs the spec against the teaching example and rejects
non-reproducing specs; registry games are read-only. The same endpoint optionally stores a
**`games.summary_spec`** — a `SummarySpec` from `@workshop/shared/summarySpec`, the taught
recap formatter built in the teach flow's line-picking preview; it must render the teaching
example to something, and an absent `summarySpec` on a re-teach clears the stored one) →
the item's stored rule string
`items.score_regex` (three generations decode: bare regex, `count:<token>`, `spec:<json>`)
→ first-number-anywhere fallback only when no parser exists at all.

**First-teach is open; re-teach is admin-only; both are audited.** Any signed-in user can
teach a non-registry game's FIRST spec (the tap-the-score flow the client surfaces on a
game's first paste, when `games.score_spec IS NULL`). Once a spec exists, only an admin
(`isAdminUser`) may overwrite it — `PUT /:id/score-spec` 403s a non-admin re-teach — so a
stranger can't silently repoison a shared rule a teammate already fixed (it's the one write
surface that mutates a global catalog row). Registry games stay read-only for everyone. Every
successful teach appends a `game_spec_revisions` row (same transaction: `taught_by`, both
specs, direction, `example_raw`) and pings `#workshop-admin` (`score_spec_taught` in
`opsNotifications.ts`). Revert a poisoned config by copying the prior revision's values back
onto `games`, then `scripts/rescore-game.ts`. If you add another path that writes
`games.score_spec` / `summary_spec` / `score_direction`, write the revision row there too and
apply the same first-teach-vs-admin-reteach gate. The client mirrors the gate: admins get a
"Re-teach scoring" entry in a game's kebab menu (`GamesHome`) + the teach chips even when a
spec exists (`canReteach` on `GameScorePasteSheet`); non-admins only see chips on first paste.

A leaderboard item's `game_id` was set by migrations 0027/0029 for historical rows and
still self-heals on item create/edit (`routes/v1/items.ts`). Post daily scores to
`/v1/games/:id/scores`. [PR #356](https://github.com/joshlebed/workshop/pull/356) retired
the Lists score bridge. [PR #357](https://github.com/joshlebed/workshop/pull/357) dropped
`item_scores` in migration `0038` after confirming the scores existed in `game_scores`.
Keep `rescore-game.ts` on `game_scores` only.

Keep `isRetiredGameListConfig` in `routes/v1/lists.ts`. Creating, duplicating or changing
a list to introduce `leaderboard` or `item_kind='game'` returns HTTP 400 with
`legacy_game_lists_retired`. Keep the legacy "Geo games" row hidden from `GET /v1/lists`.

**Changing a game's scoring rule only fixes new posts** unless you also run
`scripts/rescore-game.ts` (`--game-key=<key>` / `--game-id=<uuid>` / `--all`; `--dry` first;
it rewrites only rows the legacy parser wrote and skips any row with a `parse_status`)
— it replays the current parser over stored `score_raw` in both `game_scores` and legacy
`item_scores`, importing the real parser so it can't drift. The client mirrors the same
distillation for _display_: Games standings rows and the Games clipboard recap render through
`summarizeGameScoreBody` in `apps/highscore/src/games/lib/scoresSummary.ts` (formatters live on the
registry), which strips URLs/headers so a URL-only share shows "Played", never the raw link;
Games recaps append a **play link** (`/g/:token`, see `game_share_links` below), not a
friend-invite or list link. The paste sheet previews the parse client-side
(`apps/highscore/src/games/lib/scoreSpecs.ts` mirrors the backend chain) — keep the two chains in
sync. (Workshop's old copies were deleted with its Games UI on 2026-11-06.)

## Game code sandbox (`lib/gameCode/`) — stored JS runs in QuickJS, in a worker thread

The runtime for per-game `parse(raw)` / `format(raw)` code stored in the DB. The code is
untrusted (LLM-written from pasted text, or operator-written). Call it only through
`lib/gameCode/runtime.ts` (`runParse`, `runFormat`, `validateCode`) — those never throw or
reject for anything the code does and always settle within a bounded time. The contract the
stored code must satisfy, every limit, and the measured latency are in
`lib/gameCode/README.md`; the teach prompt is written from that file, so keep it exact.

- **Parse is tri-state and the three must stay distinct**: `score` (a number), `noResult`
  (`parse` returned `null` — a legitimate loss), `failed` (threw, timed out, returned
  anything else). Never collapse `noResult` and `failed` into one null, and never add a
  "first number in the text" fallback.
- **`runJob` itself lives in `@workshop/shared/gameCodeSandbox`** (limits, language surface,
  prelude, result classification) because the HighScore client runs it too, on the plain-JS
  QuickJS build; `sandbox.ts` here only loads the WASM build and re-exports it. Keep
  `quickjs-emscripten-core` and both `@jitl/quickjs-*` variants on one version, and treat a
  change to that file as a change to what every installed client reads until its next OTA.
- **Two timers.** An instruction budget inside QuickJS (deterministic; stops loops and regex
  backtracking in 10–70 ms) and a 250 ms wall clock enforced by **killing the worker
  thread**, because QuickJS built-ins (`indexOf`, `repeat`) never yield to the interrupt
  handler. Don't move execution onto the request thread: an in-thread run cannot be stopped.
- **Fresh runtime + context per run, no host functions, input passed as a value.** If you
  ever expose a host function to the VM, that function is the new attack surface.
- **The stack limit is two numbers sized together** (`STACK_LIMIT_BYTES`, `WORKER_STACK_MB`
  in `limits.ts`). QuickJS's cap can't see the native stack its parser and `JSON.parse`
  recurse on; on Node's default 4 MB worker stack, source nested to the code-size cap trapped
  the WASM module and cost a worker restart per hit. The worker gets 64 MB, and the prelude
  removes `eval` and the function constructors so depth stays bounded by `MAX_CODE_CHARS`.
  Raising the code cap, or giving stored code a way to compile source, means re-measuring.
- **`sandbox_unavailable` is about the sandbox, never the code.** `validateCode` returns
  `unavailable: true` for it instead of a mismatch; anything that gates on validation must
  retry or fail soft on that, not reject the code.
- **The sandbox is its own bundle file.** `scripts/bundle.mjs` emits
  `dist/gameCodeWorker.cjs` (QuickJS WASM embedded, ~890 KB) beside `lambda.js` and tells
  `runtime.ts` where it is through an esbuild `define`; from source (tsx, vitest) `runtime.ts`
  bundles the worker in memory with esbuild instead. `bundle.test.ts` runs the real bundler
  and executes a job in the output, so a broken worker build fails CI, not a deploy.
- **QuickJS is compiled with `--liftoff-only`** (set process-wide in `loadQuickJS`). With
  V8's default WASM tiering the first run after a cold start took ~410 ms on a throttled
  Lambda, past the kill timer. Re-run `scripts/bench-game-code.mjs` (see its header for the
  Lambda-like docker invocation) after changing a limit or the Node runtime.

### Where the code lives: `games.parse_code` / `format_code`, versioned

- **The database is the source of truth.** `games.parse_code`, `games.format_code` and
  `games.code_version` hold what runs; every write appends a `game_code_revisions` row
  (`version`, both code blocks, `source` = `seed` | `spec` | `operator` | `teach`,
  `authored_by`, `note`, the `examples` it was validated against). Revert = write the
  previous version's code back as a new version. `parse_code IS NULL` means untaught: its
  scores are `failed` (reason `no_code`), never a guessed number.
- **`lib/gameCode/builtin.ts` is the seed, not the source of truth.** It holds the registry
  games' `spec` + `formatShareBody` ported to stored code; migration `0043` (generated from
  it by `scripts/generate-game-code-seed.ts`, pinned by `seed.test.ts`) installed it. Editing
  it after `0043` has shipped fails that test on purpose — change a game in the DB, or write a
  new migration. `builtin.parity.test.ts` checks every fixture in the legacy parser/formatter
  test files against the registry, so adding a fixture there tests the stored code too.
- **Taught specs become code through `lib/gameCode/specCode.ts`**: `var SPEC = <json>;` plus
  a fixed interpreter. `0043` builds the same text in SQL for specs taught before it. If you
  change an interpreter, existing rows keep the old text (they are data now).
- **A registry game has its code from the moment its row exists.** Rows that existed when
  `0043` ran were seeded by it; every row created later goes through `findOrCreateGame`,
  which writes `builtinGameCodeFor(...)` and a `seed` revision in the same transaction. The
  one path that bypasses it is a catalog-row migration (the `0036` shape, a raw `INSERT`):
  that migration must set `parse_code` / `format_code` / `code_version = 1` and insert the
  `game_code_revisions` row itself (copy a statement pair from `0043`), and the game needs an
  entry in `builtin.ts`.
- **`game_scores.parse_status`** (`score` | `no_result` | `failed`, CHECK-constrained),
  **`score_summary`**, **`code_version`** and **`score_source`** (`parsed` | `picked`,
  CHECK-constrained; nothing writes `picked` yet — it is for the correction flow in
  `docs/highscore-score-validation-spec.md`) record what the code made of each row at upload.
  All NULL = written by the legacy parser; `score_value` NULL then means "loss or unread",
  indistinguishably. `lib/gameCode/scoring.ts` (`scoreWithGameCode`) is the one function that
  turns sandbox results into those three values — use it, don't re-derive them.
- **Re-check against real data before changing a game's code:**
  `EVAL_DATABASE_URL=<read-only prod/branch url> pnpm --filter @workshop/backend exec tsx
scripts/compare-game-code.ts --examples=3` prints, per game, legacy parser vs stored code
  and legacy display text vs new summary, with every class of difference. The sandbox's
  local Postgres is the dev seed (6 scores), not prod — use `--snapshot` / `--save-snapshot`
  with a read-only export, and keep the snapshot (real users' text) out of the repo.

### The write path: `GAME_CODE_PARSING` = `off` (default) | `shadow` | `on`

`lib/gameCodeService.ts` is the only bridge between the score routes and the sandbox.

- **The mode in force for a user is `codeParsingModeFor(userId)`** — `on` for Games beta
  accounts (`lib/gamesBeta.ts`), else the global flag (`var.game_code_parsing`). Same shape and
  same rule as `recognitionModeFor`: every gate reads it, never `getConfig().gameCodeParsing`.
- **`off`**: the legacy parser alone. No sandbox, no log line, and the response carries no
  new fields — byte-for-byte what it was. **`shadow`**: stores and returns exactly what `off`
  does; the game's code also runs and one `kind: "game_code_shadow"` line records
  `legacy_value` / `code_status` / `code_value` / `change` / `outcome: agree | disagree`.
  **`on`**: the stored code is authoritative — `parse_status`, `score_value`,
  `score_summary`, `code_version` are written, and `parseStatus` / `scoreSummary` are returned
  on `GameScore`, standings entries and friend-profile scores (`scoreCodeFields`).
  `./scripts/logs.sh --filter game_code_shadow` reads the shadow results; the log never
  contains the share text or a thrown message (those can quote it).
- **Response fields appear only on rows stored code parsed.** One board can mix both kinds
  (a beta account next to everyone else), so clients fall back per row, not per response. If
  you add a path that returns a score, spread `scoreCodeFields(row)` into it.
- **Standings order comes from `rankEntries` in `@workshop/shared/ranking`. HighScore uses
  the same function for pending posts.** scores by direction; then `no_result` rows in last place, all sharing the rank
  after the last score (three scores → each loss is 4th); then `failed` rows and legacy rows
  with no value, unranked. On a day with no scores at all, losses are unranked too — "last
  place" needs a score to be behind, and rank 1 would give every loss the top-rank badge. A row with no `parse_status` ranks exactly as it did before stored
  code — a legacy null is "loss or unread, nobody recorded which", so it is never ranked.
- **The HighScore client shows the server's text and formats nothing when it has it.**
  `summarizeGameScoreBody` (`apps/highscore/src/games/lib/scoresSummary.ts`) returns
  `scoreSummary` as-is whenever `parseStatus` is present — standings rows, the board, the
  friend profile and the clipboard recap all go through it — and only otherwise runs the
  local registry / summary-spec / cleaned-text chain. `parseStatus` is the marker, not
  `scoreSummary`: a null summary with a status means "nothing to show" ("Played"). The paste
  sheet asks the preview endpoint through `useScorePreview` and shows no caption while that
  is in flight, rather than the local parser's guess. Everything that decides that behaviour
  is in the React-free `lib/scorePreview.ts`; the app has no component test renderer, so
  `scorePreview.test.ts` drives it with a real `QueryClient` + `QueryObserver` and only the
  network call mocked. Put new preview logic there, not in the hook. The friend-profile fields pass through
  a zod schema in `packages/api-client/src/friends.ts`; a new score field must be added
  there or it is silently stripped.
- **A post never fails or hangs on the sandbox.** `resolvePostedScore` waits at most
  `GAME_CODE_BUDGET_MS` (1.5 s; a warm run is ~1 ms). The upsert sets every score column on
  every write, so a re-post under a different mode can't leave a stale status behind.
- **A sandbox failure is not a code failure, and they store different things.** If the code
  gave a verdict — threw, returned junk, ran out of its budget, had to be killed — the row is
  `failed`. If the SANDBOX never answered (`sandbox_unavailable`, or over the 1.5 s cap) and
  the game has a legacy spec (registry or taught), the spec's reading is kept instead of
  being thrown away: a legacy-shaped row (no status, no summary, no source) with
  `code_version = 0`, plus one `kind: "game_code_unavailable"` error line. With no legacy spec
  the row is `failed`. `parseFirstNumber` is never used on this path — `legacySpecReading`
  goes to `evaluateScoreSpec` directly because `parseScoreValue` would fall back to it.
- **`code_version` on a score reads three ways:** NULL = code parsing was not in play; `0`
  with no status = it was on but the sandbox was down and the legacy spec's value was kept;
  otherwise the code version that read the row (`0` with `failed` = the game had no code).
  `score_source` is `parsed` on every row stored code read, NULL otherwise.
- **`POST /v1/games/:id/scores/preview`** is the paste sheet's dry run (same code, same
  budget, stores nothing); 404 unless the caller's mode is `on`. Clients read
  `capabilities.codeParsing` on `GET /v1/games` instead of probing.
- **`lambda.ts` pre-starts the worker at init when the global flag is not `off`**, because
  init runs at full CPU and a request at a fraction of one (0.29 vCPU at the 512 MB this was
  measured at; ~0.58 at today's 1024 MB — worker start: ~75 ms vs ~300–700 ms).
  With the flag off, beta accounts pay that once per cold container on their first post.
- **`PUT /:id/score-spec` (the old teach flow) also writes code**: the compiled spec, a
  bumped `code_version` and a `game_code_revisions` row, in the same transaction as the spec.
  Its "first teach is open" rule now means "no spec AND no parse code": a game an operator
  gave code to is admin-only to re-teach, or any user's first paste would replace that code.
  Migration `0044` converts any spec taught between `0043` and that release.
- **Operators change a game's code with `admin:game-code`** (`scripts/set-game-code.ts`;
  `--show`, `--dry`, `--parse=<file>`, `--format=<file>`, `--revert=<version>`). It refuses to
  write unless the code reproduces every stored score with a known result — rows stored code
  parsed, and legacy rows that hold a number; a legacy NULL is "loss or unread" and constrains
  nothing. `--accept-changes=<id>` is the escape hatch for a game whose stored values were
  wrong (Krillion's puzzle numbers): run `--dry`, read the list, pass the id it prints. The id
  is a hash of the exact differences (rows, text, old and new reading), so a score posted or
  edited between the dry run and the write invalidates it. `--by` must be an admin account.
  The yes/no is `decideGameCodeChange` in `lib/gameCode/admin.ts` (the teach flow should
  call the same function): a sandbox that could not run the code is never a yes, because an
  empty mismatch list from a validation that did not run proves nothing.
  **It never re-parses history** — rows keep their values and `code_version` shows which code
  read them (`admin:reread-scores` does that). A new parser does clear `parse_conflict_at` and
  re-derive `pick_adjusted`, like a teach or a rollback. Reviewed replacement parsers live in
  `lib/gameCode/handwrittenParsers.ts` (examples + texts that must fail, run in the sandbox by
  its test). Use `admin:game-code --game=<ref> --handwritten --dry` to check the matching parser
  and formatter together. For games in `lib/gameCode/scorecards.ts`, both scripts come from
  the same reader and examples. A time reader sets `score_unit` in the same transaction.
  Code revisions only track scripts, so a code revert leaves the unit alone.
- **Hand-written formatters live in `lib/gameCode/handwritten.ts`**, one `format` block per
  game keyed by `game_key` or `normalized_url`, each with the shares it must render and the
  reviewed `expectedSummary` (`handwritten.test.ts` runs them in the real sandbox). For a
  formatter-only change on a game that already has a parser, install
  with `admin:handwritten-formatters` (`scripts/apply-handwritten-formatters.ts`): dry run by
  default, the same `planGameCodeChange` gate as `admin:game-code` per game, a skip when the
  stored block already matches, `--apply --by --note` to write. Edit the block there, re-run,
  and the revision history shows the change. A formatter change only affects new posts, so
  follow it with **`admin:reformat-scores`** (`scripts/reformat-scores.ts`): re-renders
  `score_summary` on every row stored code already read with the game's current format code,
  writes nothing else (value, status, source and `code_version` stay), guards each write on
  the row's text and old summary, and is dry by default. Registry games keep their
  `formatShareBody` in the shared registry untouched: `builtin.parity.test.ts` requires a
  registry formatter and the seed block to agree, so a registry game formatted only in the
  DB (Wordle, Framed, Strands, Spelling Bee) is formatted by the server and the client's
  local fallback stays the cleaned text. To change a registry game that has a parser or
  formatter, edit its registry entry and add a `scorecards.ts` entry under its `game_key`:
  the parity test then holds the registry to that scorecard instead of the seed (Satle).
- **History is re-read by `admin:reread-scores`** (`scripts/reread-scores.ts`, core in
  `lib/gameCode/reread.ts`) — the spec's one-off re-read and the successor to
  `rescore-game.ts`. Dry run by default; `--apply` is an operator decision, never something to
  run because a diff looks clean. It only decides LEGACY rows (no `parse_status`): it never
  touches a row stored code already read or one whose value was `picked`, writes only the
  reading (`score_value`, `parse_status`, `score_summary`, `score_source = 'parsed'`,
  `code_version`) so no date or row count moves and streaks cannot change, guards each write
  on the row still being the one it read, and leaves a row undecided — not `failed` — when
  the sandbox was unavailable. **Order matters:** a game with no parse code has every legacy
  row turned to `failed`, losing whatever number it stored (correct for Krillion's puzzle
  numbers — but a plain run will not visit those rows again, since they are no longer
  legacy rows). Teach or fix a game's code first, or pass `--skip-untaught` / `--game=`.
  `--include-failed` also re-reads `failed` rows that an OLDER code version read — the way to
  recover rows after a game's code is fixed (Geozee's 10-07 row, 2026-10-08). A `failed` row
  the current version read is skipped (same code, same text, same answer), which is what makes
  a second run a no-op; rows holding a score or a no-result are never re-read by that flag.
  `--include-read-by=<v>` (one `--game`) re-reads every non-picked row an older version `<v>`
  read, whatever it stored — the undo for a version that read scores wrongly (Plain's teach v2,
  Dec 2026, stored the first digit of each distance). Picked rows are never touched. Use `--public`
  for any output that leaves the sandbox: the repo is public, and the default report prints
  user ids and full share text.
- **Operators set a game's direction with `admin:game-direction`**
  (`scripts/set-game-direction.ts`, core in `lib/gameDirectionAdmin.ts`). Dry run by default
  (prints before → after and on how many contested days the winner changes); `--by` must be an
  admin (id or email) even for a dry run, and `--apply` needs `--note`. It writes
  `games.score_direction` and a `game_direction_revisions` row (from, to, author, note) in one
  transaction, guarded on the game still having the old direction, clears pending two-user
  requests and leaves `direction_set_by` NULL. No score moves; boards re-rank on read. In-app
  changes (`lib/teach/direction.ts`) do not write that table — they are logged as
  `direction_change` events.

### Score posts can name the revision they replace (`expectedUpdatedAt`)

Both handlers of `PUT /v1/games/:id/scores` use `writeScoreIfCurrent`. An omitted
`expectedUpdatedAt` keeps old clients’ unconditional upsert. Null means insert only.
An ISO time updates only that revision, compared at the millisecond precision of the API.
Check before parsing and again in the SQL write. Matching text, pick and any submitted
note let a retry finish missing side effects without moving the revision. Other stale
posts return 409 `SCORE_CONFLICT`. Note-only edits do not advance the revision.
Count `score_precondition` by outcome (replay or conflict) and `score_followup_failed`
for failures after a score landed. These events include the app version and no score text.

## Teach v2 (`lib/teach/`, `routes/v1/gameTeach.ts`) — picks, previews and LLM-written parsers

Product spec: `docs/highscore-score-validation-spec.md`. A user who disagrees with (or has no)
parse taps a **computed candidate**; that pick always fixes their own score, and — when the
text names the game by label or URL — becomes a confirmed example the game's parser is
re-taught from. `simpleScores.ts` labels standalone literals and simple named fraction or
time headlines locally (`teach_targets.step = local_targets`). A first teach from such a
headline can use a fixed parser in its first evaluation slot (`parser_accept.step =
headline_parser`). It still runs the sandbox gates and uses the normal revision transaction.
Local work spends no model budget. The two model steps use the OpenAI Responses API via plain `fetch` (`openai.ts`: one
POST, one timeout, strict JSON schema out, zod on the way back in, never throws):

1. **find targets** (`findTargets.ts`, 4s budget) labels the candidates and names the likely
   score. It answers with candidate _numbers_ only; values are never the model's.
2. **write code** (`writeCode.ts`, 6.5s per call, at most two calls per teach) writes `parse(raw)`.
   Its prompt quotes `contract.ts`, a verbatim copy of the README sections
   (`contract.test.ts` fails on drift) and must keep the thousands-separator sentence.

- **Gate everything on `teachModeFor(userId)`** (`gate.ts`): `on` for Games beta accounts,
  else only when `GAME_TEACH` (`off` default | `on`; not in Terraform yet) **and**
  `GAME_CODE_PARSING` are both `on`. Clients read
  `capabilities.teach` on `GET /v1/games`. With it on, the two handlers in `games.ts` hand
  over before reading the body: `PUT /v1/games/:id/scores` to `handleScoreUpsertV2` (edge-input
  gate, `scoreShareWithinBudget`, status / source / version stored, optional pick) and
  `POST …/scores/preview` to `handleScorePreviewV2` (the code-parsing preview plus a `teach`
  block: candidates, derivation, wrong-game match, same-text day). With it off both run
  exactly as the code-parsing layer wrote them. Teach assumes stored-code parsing: a caller it
  is on for is parsed by code whatever `GAME_CODE_PARSING` says.
- **The model is called only by `POST …/scores/candidates` and `POST …/parser/teach`** — never
  by a preview or a post. Both are rate-limited per user per minute and per day. Don't add a
  model call to `previewScore` / `saveScore`.
- **A post hands back the game's standings and, when no preview was seen, the check.**
  `handleScoreUpsertV2`'s response carries `standings` — the posted day's ranked block for that
  one game, built by `loadGameStandings` (`lib/gameStandings.ts`, the same loaders `GET
/v1/games` uses) — so the client writes the server's ranking into its cached list instead
  of refetching every game. Posting never waits on a preview on the client, so a post may
  arrive with `previewSeen` unset: only then does the post run the two checks a preview
  would have shown (`wrongGameFor` inside `POST_RECOGNITION_BUDGET_MS` = 400 ms, and
  `sameTextDay`) and return them as `check` for the client to show on the row after the
  fact. A post with `previewSeen: true` runs neither and has no `check`. The legacy write
  path returns just `score`, as before.
- **A pick never carries a value.** The client sends a feature id; the server recomputes
  `computeScoreFeatures(raw)` (`@workshop/shared/scoreCandidates`) and reads the value itself.
  `parser/teach` takes only a `periodKey` and learns from the caller's own stored pick.
- **Acceptance gates, in order** (`acceptance.ts`, run through the real sandbox): sandbox
  limits → alteration test (`alteration.ts`: nudge the picked number / swap one grid cell / add
  a row / move the marker, and the result must follow — on the teaching example _and_ every
  older confirmed pick, which is what defeats code that special-cases one text) → reproduces
  every confirmed pick in the 30-day window → leaves other users' read scores unchanged. Then
  unread rows in the window are re-read. `decide()` turns the evaluation into
  `accept | switch | conflict | reject`. Only `accept` and `switch` write code, and **only a
  `switch` may move another user's read score**. A switch needs at least two **correcting**
  users who outnumber the contradicted ones, where a correcting user is one whose confirmed
  pick the new code reproduces and the _current_ parser does not — a pick that merely still
  parses is not a vote, and one user correcting twice is one vote. It holds against any
  parser, confirmed by a pick or not: two players correcting a seeded or operator-written
  parser the same way replace it (that is how a Worldle-style breakage gets repaired without
  an admin). One correction alone is a `conflict` when it contradicts a confirmed pick (the
  game is flagged, `games.parse_conflict_at`, one `pick_conflict` log line) and a plain
  `reject` otherwise. On a switch only rows the **outvoted version itself** read are re-read
  (`rowsReadByOutvoted`: `game_scores.code_version` equals the game's current version); rows
  from earlier versions and rows holding a user's own pick keep their values. The
  `parser_accept` line carries `rows_changed` and `rows_differing_kept`, and the Discord ping
  the count re-read.
- **A teach is bounded in time and in sandbox runs.** `evaluateCode` takes `deadlineMs` and
  ends with `noVerdict` (`deadline` or `sandbox_unavailable`) rather than a verdict it did not
  reach — the teach then reports `unavailable`, never an accept. It stops at the first
  `sandbox_limit`. `sampleWindow` cuts the window to the newest 200 distinct texts plus the
  newest 40 confirmed picks (rows past the cut are neither checked nor rewritten; the log
  line says `window_truncated`). `worstCaseSandboxRuns` in `teach.ts` is the arithmetic —
  1195 runs for a whole teach — and `teach.test.ts` pins it: change a cap and that test tells
  you the new number.
- **Model spend has a global daily cap**: `claimTeachLlmCall` (`budget.ts`) counts every call
  of both steps in one `rate_limits` row per UTC day (`teach.llm.global`, 500/day). Spent or
  unreadable means no call — it fails closed and logs `kind: "teach_llm_budget"`. Any new
  model call in teach must claim from it first.
- **"Read" is defined by `isRead`**: a row with a `parse_status` was read by code. A legacy
  row (no status) counts only if the game's _current_ code reproduces its stored value; with
  no code, it counts only if the game had a legacy spec (`hasLegacySpec`: registry or taught
  `score_spec`) — that spec produced the value, so a first teach may not move it. A game
  with neither has no read rows: its legacy values are the first-number guess (Krillion's
  83 was the puzzle number), they never block a teach, and an accepted teach re-reads them.
- **Rows holding a pick keep their value** when the parser changes; only `pick_adjusted`
  (the "adjusted" label) is re-derived by `recomputeAdjusted` after every version change.
  "Adjusted" means the parser read the text and got something else (`isAdjusted`): an unread
  text, or a game with no parser, is never adjusted.
  If you add another path that writes `games.parse_code`, call it there too.
- **An accepted teach re-reads every unread row in the window, whoever owns it** — failed
  reads and the legacy first-number rows above — writing value, status, summary,
  `score_source = 'parsed'` and `code_version`. The owner's teach mode is not consulted: an
  unread row has nothing to protect. (It was, until the first prod teach left other players'
  Krillion rows on the puzzle number.) `parser_accept` logs `rows_newly_read` and, of those,
  `rows_legacy_newly_read`. Only a **switch**, which moves real readings, still skips rows
  of accounts teach is off for — reachable only while the kill switch is set.
- **A row a teach re-reads gets a summary in the same write** (`summariesFor` in `teach.ts`:
  the game's formatter if it has one, else `formatShareBodyFallback`; a summary already
  stored is kept). A status with a NULL `score_summary` reaches the client as "nothing to
  show" → "Played", so never write one without the other. Rows that already are in that
  state are covered at read time: `scoreCodeFields` falls back to the cleaned text when you
  pass it `scoreRaw`. The client states the number itself ("Score: 415") on every read row
  of a game with no formatter, which it learns from `Game.hasFormatter` (`toGameShape`).
- **Discord pings only for an accepted parser or direction change** (`parser_taught`,
  `direction_changed`). Conflicts, rejected attempts, sandbox failures, rollbacks and unread
  posts are log lines: one per event through `logTeachEvent` (`log.ts`), `kind` =
  `score_parse | score_preview | score_input_rejected | score_pick | parser_accept |
pick_conflict | direction_change | game_recognition | sandbox_failure | parser_rollback`,
  each with request id, user, game, day and parser version. `parser_accept` also carries the
  generated code, the failed gate, token counts and `llm_ms` / `gates_ms`.
- **Model latency is on the log lines — read it there, don't re-sample.** Both steps log
  `step`, `llm_ms`, `llm_budget_ms`, `llm_timed_out` and `elapsed_ms`: step 1 on
  `kind: "teach_targets"` (one line per label call; budget 4 s, which only decides whether
  labels arrive — the chips are already on screen and the client starts this call alongside
  the preview, not after it), step 2 on each `kind: "parser_accept"`
  attempt (6.5 s per call inside the 12 s teach budget). In CloudWatch Logs Insights on
  `/aws/lambda/workshop-prod-api`:
  `filter kind = "teach_targets" and step = "find_targets" | stats count(*), pct(llm_ms, 50), pct(llm_ms, 95) by llm_timed_out`
  — swap in `kind = "parser_accept" and step = "write_code"` for step 2.
- **Code is written through `applyGameCodeChange`** (`lib/gameCode/admin.ts`, source
  `teach`), inside the transaction that also re-reads rows and settles picks, after a
  `SELECT … FOR UPDATE` check that `code_version` has not moved. Teach does **not** use
  `planGameCodeChange`: that validates against every stored score ever, the spec's gates are
  the 30-day window above.
- **Rollback** is `POST /v1/games/:id/parser/rollback { version }` (admin only): the old code
  is written back as a new version with its own `game_code_revisions` row (source `operator`),
  the same thing `admin:game-code --revert` does, plus the `pick_adjusted` recompute.
- **Live check** (real OpenAI, skipped in CI):
  `cd apps/backend && set -a && . ./.env && set +a && TEACH_LIVE=1 pnpm exec vitest run
src/routes/v1/gameTeach.live.test.ts` — prints step latencies, tokens and gate results.
  Re-run it before changing either prompt or model.

## Migration journal `when` values must be monotonic

The drizzle migrator records each migration's journal `when` as `created_at` and only
applies migrations whose `when` exceeds the newest applied `created_at`. Migration 0031
shipped with a hand-mangled future `when` (1781590000000 = 2026-06-16), which silently
blocked every later migration on any DB that had applied it; the journal entry was
corrected and `src/db/migrate.ts` carries a one-time fixup that rewrites the recorded row
(delete it once prod has run it). If you ever hand-edit `drizzle/meta/_journal.json`, keep
`when` strictly increasing and never in the future.

## One order per list (`lib/positions.ts`, migration 0058)

Every list is one hand-ordered sequence on `items.position` (sparse ints, ascending = top);
the root CLAUDE.md order bullet has the rules and the legacy move shapes. Backend specifics:

- **Every write that puts a row on a list gives it a position**, or it is unplaced: `createItem`
  (top, or the bulk paste's `topPositions`), Letterboxd accept (top), duplicate (source order,
  inbox after). Sync inserts stay `position NULL` on purpose: that is the inbox. A new insert
  path must pick one of the two deliberately.
- **`fetchItemsForList` reads newest first and sorts the list by position in JS** (a stable
  sort), so completed rows tie-break newest first exactly as before 0058. It returns
  `open` / `inbox` plus the legacy `ordered: []` / `unordered` previous bundles read.
- **Removing a list's last source folds its inbox in below the list** (`appendUnplaced`, called
  from `reconcileListModules`).
- **The two hidden legacy `leaderboard` lists** keep their old reading (newest first: their
  positions were never sent) and are never touched by 0058. Nothing renders them.

## Letterboxd-match lists (`letterboxd` module) — three-layer model

The match feature splits across three storage layers; know which one you're touching:

1. **Account**: `users.letterboxd_username` + per-user cache `letterboxd_watchlist_films`
   (replaced wholesale by `syncUserWatchlist`, keyed by canonical film slug). Connect via
   `PUT /v1/users/me/letterboxd` — it scrape-validates and runs the initial sync inline.
2. **List**: the `letterboxd_match` source (config `{}`) joins members' caches and
   materializes films on ≥2 members' watchlists as `kind=movie` items
   (`lib/sources/letterboxdMatch.ts`). It refreshes member caches stale past 6h during
   sync; a member's failed scrape degrades to their stale cache. Dedup is by
   `content->>'letterboxdSlug'` **checked in code against archived rows too** (the tmdbId
   partial index only backstops enriched films) — an archived film must not resurface.
3. **Item**: `items.suggestion_state` (`'pending'` | NULL) + `item_acceptances` rows drive
   the suggest/accept flow (`routes/v1/letterboxd.ts`). The suggester gets an acceptance
   row at suggest time; the first acceptance from a _different_ member promotes
   (`suggestion_state → NULL`). Withdrawal never re-pends. Workshop **cannot write to
   Letterboxd** (no public API) — "accept" records intent and the client deep-links to the
   film page; the next watchlist sync verifies via the read-time `watchlistOf` state.

Read-time annotation (`annotateLetterboxd` in `routes/v1/items.ts`) attaches
`item.letterboxd = { watchlistOf, pending, acceptances }` when the module is on — never
stored on the row, always derived from the caches. Pending items bucket into the
`suggested` section of `ListItemsResponse` (empty array on every other list).

The per-user watchlist cache write must stay schema-aware. A raw
`INSERT INTO letterboxd_watchlist_films ... VALUES ${sql.join(...)}` looked fine in unit tests
but failed in prod on large public watchlists after the scrape had already succeeded
(`ERR_INVALID_ARG_TYPE` from postgres-js during the first 200-row bind), surfacing to the client
as a generic `/v1/users/me/letterboxd` 500. Use Drizzle `.insert(letterboxdWatchlistFilms)`
chunks inside the existing transaction so timestamp/text/null encoders stay attached and a failed
refresh cannot leave the cache half-cleared.

## Profile pictures use private S3 objects

`PATCH /v1/users/me` accepts a raster data URL for upload, the current API URL for no
change, or null to clear. Both `auth.ts` and `users.ts` return the stable API URL. Keep
expiring signatures out of those payloads and logs. The avatar routes send the bytes
themselves, cacheable for a year at a versioned URL. Never redirect to a signed S3 URL:
each signature is a new address, so phones downloaded every picture again on every view.
They send a 264px copy (`readAvatar`, stored at `small/<key>`), not the upload. Delete both
together through `discardImage`.
Use the row's nullable `avatarVersion` for lists so missing pictures cost no requests.

## Games surface is canonical for daily-game scores

The Games tab (spec §3, G1a) has its own tables — `games` (global catalog, deduped by
`normalized_url` via `normalizeGameUrl` from `@workshop/shared/games`), `user_games`
(per-user ordered selection), `game_scores` (`(game_id,user_id,period_key)` PK). The Games
router still owns only those tables directly, but leaderboard-list items can point at the
same `games` row through `items.game_id`; the list score routes translate legacy `item_id`
requests into canonical `game_scores` reads/writes and return the old response shape keyed by
item id. Shared helpers live in `lib/gameCatalog.ts` (URL normalization, registry lookup,
parser) and `lib/userGames.ts` (idempotently add to My Games). The catalog seed lives in
migrations `0023`/`0031`/`0032` and must stay in sync with the shared registry's
`CATALOG_GAME_DEFINITIONS` (each entry's `title`/`canonicalUrl`); `games.test.ts` enforces it. Every `games` row carries an
`icon_url` (the Games tab card thumbnail): `findOrCreateGame` sets it at insert — preview
favicon when the caller passes hints (POST `/v1/games` wires `resolveLinkPreview` as a lazy
provider, awaited only when a row is actually created), Google s2 favicon otherwise — and
unknown games prefer the preview's page title (via `cleanGameTitle`) over the hostname.
Migration `0028` backfilled s2 favicons for pre-existing rows;
`scripts/backfill-game-metadata.ts` upgrades rows to real favicons / preview titles and is
safe to re-run. Routes are flag-gated **inside
the router** (404 when off): on when `STAGE=local`, otherwise requires `ENABLE_GAMES=1` in
the Lambda env (set by Terraform).

**Posting together** uses one `game_scores` result owned by its poster. An insert trigger
reserves the poster’s slot in `game_score_players`. Accepting adds a player there, subject to
the same daily key. Use `game_score_credits` for per-player readings and activity, and
`game_score_players` for existence and streaks. Rank only `game_scores`. Corrections keep
accepted players and retire pending invitations by clearing `play_group`. The owner can add
invitations to today's saved result with `POST /v1/games/:id/scores/:periodKey/invitations`.
Lock and compare the revision, reuse its group and leave the score timestamp alone. Removing a player
deletes just their credit. Removing the post cascades to all players, replies and reactions.
`canViewScore` grants friends of any player access while honoring blocks. Keep the narrower
audience for legacy notes and replies. See `scoreInvites.test.ts` and `sharedScoreMigration.test.ts`.

The friend graph lives in `friendships` (one canonical row per
pair, `user_low < user_high`; `lib/friends.ts` is the only writer and owns the invariant)
with invites in `friend_requests` (`routes/v1/friends.ts`, same flag gate as
games). **Two row shapes share `friend_requests`, discriminated by `invitee_id`**: share-link
invites (`invitee_id IS NULL`, `token` set) and directed user-to-user requests (`invitee_id`
set, `token` NULL). Share links stay **reusable, not single-use**: anyone who opens
`/friends/accept/:token` can accept and form an edge, any number of times — the `friendships`
table is the source of truth and the insert is idempotent. `POST /v1/friends/invite` returns
one stable link per inviter (reuses the oldest `invitee_id IS NULL` row — keep that filter on
any query that touches link rows); `POST /v1/friends/invite/reset` rotates the slug on that
one row (mirrors `POST /v1/lists/:id/share/reset` via the shared `isUniqueViolation` in
`lib/pgErrors.ts`), invalidating the old URL (preview + accept 404) and minting a fresh one —
it only touches the oldest/canonical link row, so legacy multi-row users don't self-collide.
Directed requests (mutuals / profile flow) exist **only while pending**: accept (`POST
/v1/friends/requests/user/:userId/accept`, or accepting the sender's share link, or a
cross-request via `POST /v1/friends/requests`) forms the edge and deletes the row; `DELETE
/v1/friends/requests/user/:userId` is both cancel and silent deny (re-requesting is allowed).
A partial unique index keeps one pending row per (inviter, invitee); the legacy `status` /
`responded_at` columns stay at defaults. `GET /v1/friends/mutuals` is a two-hop walk over
`friendships` computed in app code, and `GET /v1/friends/users/:userId` 404s when the viewer
has no relationship AND no mutual friends with the target (profiles can't probe strangers) —
**unless** the request carries `?via=<token>`, a valid play link (`game_share_links`) for the
target, which vouches the viewer in so a play-link recipient can see who they are and add them;
it attaches the target's game list for every viewer who gets a 200 (games are public), but
the period scores on those rows only for friends/self (`score: null` otherwise).
`GET /v1/games/discovery` (friends' games, ranked by how many friends play each) is
registered **before** the `/:id` routes so the literal path isn't shadowed; its `?friend=`
filter 404s for non-friends so the endpoint can't be used to probe a stranger's games.
`?users=a,b,c` (≤20 ids) ranks across an explicit set of people — friends **and**
friends-of-friends (`friendsOfFriends` in `lib/friends.ts`, blocked users dropped), the same
visibility a profile grants — so the post-accept onboarding can rank the new friend's games
together with the mutuals just requested; any other id 404s, a malformed list 400s. The
default feed omits games I already added; `?includeOwned=1` keeps them in the list (tagged
`inMyGames`, rendered non-addable client-side, sorted after every addable game) so the +
add-game sheet shows the full "what my friends play" picture instead of an empty section
when I already play everything my friends do. All ranking reads `user_games` (people's lists), never scores. `games.test.ts` and
`lib/milestones.integration.test.ts` run actual `drizzle/` migrations against in-memory PGlite
(`@electric-sql/pglite`) with `getDb` mocked — copy that pattern when a route's acceptance
criteria are DB behaviors, not just schema validation. New files get that database from
`createTestDb()` (`src/test/createTestDb.ts`: `db`, `client`, `rows`, `close`; close it in
`afterAll`). It is piloted in `friends.test.ts`, `list-summary.test.ts` and
`requestRollups.test.ts`; convert other files a few at a time, one revertable change each.
Give each test its own people (random ids) so it passes alone and under `--sequence.shuffle`.

**Play links (`game_share_links`, `routes/v1/gameShare.ts`)** are the Games-tab copy-scores
CTA — a per-(user, UTC-day) short link (`/g/:token`). Mounted at `/v1/game-share` (a
**distinct** path, not `/v1/games/...`, so it doesn't inherit `gameRoutes`' blanket
`requireAuth` — the resolve must serve link crawlers). `POST /v1/game-share` mints/reuses my
link for today (idempotent via the `(user_id, date_key)` unique index; old days' tokens keep
resolving). `GET /v1/game-share/:token` is **optional-auth** (`optionalAuth` in
`middleware/auth.ts`): a crawler / signed-out request (no bearer) gets just `{ user }` for the OG
card; a bearer that is present but expired, invalid or revoked is a **401**, never silently
anonymous, so the client's refresh-on-401 runs (a lapsed one-hour token once showed a signed-in
user the signed-out `/c` preview); a signed-in request also gets `{ viewer: { isSelf, isFriend } }`, which the in-app `/g/:token`
resolver uses to route (your own link → Games home, anyone else → the sharer's profile via the
`?via=` vouch above). A play link never forms an edge: `POST /v1/friends/requests` still accepts
a `via` from old clients and ignores it, so the request stays `pending` (`source = 'play_link'`
is only on rows from before). Nothing in the app mints play links any more; the mint stays for
old binaries. Friend-invite acceptance instead uses the challenge link's seven-day, ten-instant-join rule (`lib/friendInvites.ts`, `friend_invite_joins`); resets retain prior-join history and removed instant joiners cannot bypass removal with either link kind. The profile
`?via=` vouch stays (and also takes challenge and general invite tokens, `resolveVouchOwner`). Helpers: `lib/gameShareLinks.ts`
(`findOrCreateGameShareLink` / `resolveGameShareLink`); same games flag gate; OG card +
`/g/:token` Pages function live in `functions/`. Tests: `gameShare.test.ts` (PGlite).

**Challenge links (`challenge_links`, `challenge_link_joins`; `routes/v1/challengeLinks.ts`)**
are `/c/:token` (root CLAUDE.md has the product rules); anyone signed in can mint one. The mint route
(`challengeLinkMintRoutes`) is mounted on `/v1/games` **after** `gameRoutes`, so it runs behind
that router's `use("*")` flag gate, sunset and `requireAuth`; keep the order. Resolve and join
live under their own `/v1/challenge-links` mount (the resolve is optional-auth for the OG card,
wrapped in `withDbRetry`). The join's instant path runs in one transaction that locks the link
row, counts `friendship_created` joins, inserts the edge with `insertFriendshipEdge` (no
milestones: a failed statement would abort the transaction) and the join row; milestones and
the push run after the commit. Never use `getDb()` inside that transaction (one connection per
Lambda: it would wait on itself). `admin:merge-games` moves links and folds a same-day
duplicate's joins into the main row's link. Tests: `challengeLinks.test.ts` (PGlite).

**Emoji reactions on scores (G2c)** live in `game_score_reactions`
(`(game_id, period_key, score_user_id, reactor_user_id)` PK — one reaction per reactor per
score, tapback-style; re-reacting upserts the emoji). A composite FK to `game_scores` keeps a
reaction from outliving the score it decorates. `PUT /v1/games/:id/reactions/:periodKey/:scoreUserId`
sets/replaces, `DELETE` clears — both echo the score's full reaction summary. The setter checks
score visibility and rejects reactions by credited players. `loadStandingsByGame` includes
reactions from friends on solo posts and from the whole audience on shared posts, subject to
blocks. The emoji string is
validated by `isReactionEmoji` (`@workshop/shared/games`). When you add a new code path that
builds `GameStandingsEntry`, populate `reactions` (it's a required field now).

## Game-score recognition (`lib/gameRecognition.ts`) — which game is this paste for?

`recognizeGame(raw, candidates, { loadExamples, judge })` → `{ gameId, confidence, method } | null`.
Nothing is taught: every stored `game_scores.score_raw` is a labelled example of its game, so a
user-added game is recognizable from its first score. Evidence runs cheapest-first and stops at the
first answer: **url** (the text contains the game's host/path) → **label** (its title, or the name a
wholly-owned domain carries) → **fingerprint** (the tokens most of its stored examples share,
digit-blind and order-blind; needs ≥3 examples) → **jev** (one TypeSafe Choice over a
fingerprint-ranked shortlist of 8 plus "none", `lib/jev.ts`). The module is pure — the Jev call and
the example loader are injected — so the eval harness, the endpoint and the shadow log run the same
code; `lib/gameRecognitionService.ts` adds the DB side (candidates = My Games + catalog games the
text names; examples = the 20 most recent distinct usable scores, any player's).

- **Steps 1–3 live in `@workshop/shared/gameRecognition` and the HighScore client runs them
  too.** `lib/gameRecognition.ts` re-exports that module and adds what only the server has
  (stored examples, `selectExamples`, the Jev step). `GET /v1/games/recognizers`
  (`loadGameRecognizers`; 404 unless recognition is on for the caller) hands a client one
  `GameRecognizer` per game in the caller's My Games: id, title, URL, the fingerprint
  (token → support) and linked hosts derived from stored scores. The
  client caches them on the device and names a share's game with `recognizeWithRecognizers`
  before any request returns (`apps/highscore/CLAUDE.md` → "Share flow"). **The device also reads
  the score, with the game's own parse code** — each recognizer carries `parser`
  (`{ code, version }`) when the caller's scores are read by stored code (`teachModeFor`) and
  the game's current revision is one a person wrote or reviewed
  (`CLIENT_RUNNABLE_CODE_SOURCES`: `seed` / `spec` / `operator`). The client runs it through
  the same `runJob` as the server (`@workshop/shared/gameCodeSandbox`), on the plain-JS build
  of the same QuickJS version (`@jitl/quickjs-asmjs-mjs-release-sync`; Hermes has no
  `WebAssembly`): ~11 ms to start and ~6 ms a parse under Hermes, and
  `clientEngine.parity.test.ts` holds the two builds to identical results. **Model-written
  (`teach`) code is never sent**: a phone runs the code in-thread, with the instruction budget
  and the heap cap but no worker kill, and a built-in that never ticks (`indexOf` over 40k/20k
  characters ran 15 s under Hermes, 2026-11-16) would freeze the app instead of failing at
  250 ms. Those games are still recognized on the device and read by the server; re-saving a
  taught parser as an operator revision (`admin:game-code --game=<…> --review`, after
  reading the code) starts sending it. The server's reading is always the one stored. As
  _recognizers_ the parsers are poor — on prod text 79% of shares were read by more than one
  game's parser — so recognition stays link / name / fingerprint. Three rules
  for that payload: it carries **no score text** (a fingerprint needs ≥3 examples and a host
  ≥2, so nothing in it is one player's wording); it covers **My Games only — a
  device holds nothing about a game its player has not added, not the catalog and not what
  friends play** (operator rule, 2026-11-24; a share for any other game falls through to the
  server, whose own lookup knows the catalog); and a change to steps 1–3 or to `GameRecognizer` reaches old clients'
  caches, so bump `CACHE_VERSION` in the client's `localRecognition.ts` when the shape
  changes. A preview for a game the device recognized carries `recognizedBy`, logged as
  `game_recognition` with `source: "device"`. Measure the device-only path with the eval's
  `--no-jev` (99% recall on real shares, 2026-11-15).
- **Its queries must stay index-bounded — it runs on every score post in shadow mode.**
  Candidates are two probes: `user_games` by user, and `games` by exact `normalized_url` for the
  URLs the text links (`gameUrlKeysIn`) plus the registry games it names. Examples are one
  `LIMIT`ed backward scan per game on the existing `game_scores (game_id, period_key)` index
  ("recent" = latest puzzle day, which is why no `created_at` index was added). It reads 60 scores a
  game and downloads at most 25 distinct texts, which still leaves `selectExamples` its 20. Never filter
  `games` by an expression on title/url or window over a game's whole score history: at 20k games
  / 1.2M scores those cost 5 ms and 840 ms per post.
- **Everything runs inside a time budget** (`SHADOW_BUDGET_MS` = 400 on a score post, 2.5 s on the
  endpoint). Each DB step runs in a transaction with `SET LOCAL statement_timeout` (150 ms), so a
  stuck query is cancelled by Postgres and settles instead of being abandoned on the container's
  one connection; Jev gets whatever time is left; a final `Promise.race` cap logs
  `outcome: "capped"` for the one case those can't reach (a socket that stops answering). PGlite
  does not enforce `statement_timeout`, so the tests exercise the cap, not the cancel.

- **Games beta accounts get it regardless of the flag.** `lib/gamesBeta.ts` hardcodes a short
  allowlist of `users.id`s (ids only — no emails or names in code) and `isGamesBetaUser(userId)`;
  it is deliberately not recognition-specific, so gate other pre-release Games features on it
  too. Hardcoded because an env-var list would have to travel through Terraform. The mode in
  force for a user is `recognitionModeFor(userId)` — `on` for beta accounts, else the global
  flag — and every gate reads that, never `getConfig().gameRecognition`. Pass `c.get("userId")`:
  during an admin impersonation that is the impersonated account, so the admin sees what that
  user sees. `GET /v1/games` reports the result as `capabilities.recognition`; clients read
  that instead of probing the endpoint, so a caller without the feature never requests it.
- **Flag: `GAME_RECOGNITION` = `off` (default) | `shadow` | `on`** (`var.game_recognition` in
  Terraform) is the mode for everyone else. `shadow` logs one `kind: "game_recognition_shadow"` line per score post — predicted vs
  the game the user chose, `outcome: agree | disagree | none` — and changes nothing; `on` also
  serves `POST /v1/games/recognize` (404 otherwise), which returns a match only at or above
  `RECOGNITION_SURFACE_THRESHOLD`. Query shadow results with
  `./scripts/logs.sh --filter game_recognition_shadow`. **`shadowRecognizePostedScore` runs
  only in `shadow` mode** — with recognition `on` the decision is made (and logged as
  `game_recognition`) by the preview, or by the post itself when the client saw none (below),
  and a second run would only hold the post's response for the budget to log the same answer.
- **It must never make posting depend on Jev.** `lib/jev.ts` is one attempt with a 1.5s timeout and
  returns null on any failure; every caller treats null as "no detection". Don't add retries, and
  don't swap in `@typesafe-ai/sdk` without overriding its 10s × 3-attempt default.
- **Re-measure before changing a threshold, the prompt or the Jev model**
  (`JEV_MODEL` is pinned on purpose):
  `EVAL_DATABASE_URL=<read-only prod/branch url> pnpm --filter @workshop/backend exec tsx scripts/eval-game-recognition.ts`.
  It opens the DB read-only, holds each stored score out, and prints precision/recall per method,
  the threshold curve, confusable pairs, and Jev latency/cost. `--save-snapshot` / `--snapshot`
  reuse one export; the snapshot is real users' score text — keep it out of the repo.
- **Known limit:** sister games with one layout (GeoSports / GeoHistory) are only separable by name
  or link. A paste with both stripped is genuinely ambiguous and Jev will pick one confidently.
  `linksElsewhere` rejects a pick when the text links a site that game's shares never carry.
- **Examples are any player's scores, including players the caller has blocked.** They are sent
  to Jev as examples and never returned to the caller, so the block rules don't apply — but if
  examples ever become visible to users, filter with `blockedEitherWay` first.
- **A catalog game outside My Games is matched by its link always, by its name only if it is a
  registry game** (`catalogGameNamedBy`). Titles of user-added games are user-controlled; one named
  "Final Score" must not claim everyone's MapTap pastes.

## `GameStandings.viewerStreak` — the Games-home streak flame

`GameStandings` carries `viewerStreak` (required): the viewer's consecutive-day play streak
for that game **as of `periodKey`**, computed by `loadViewerStreaksByGame` in `lib/gameStandings.ts`.
The rule is the pure `computeGameStreak` in `@workshop/shared/games`: a run only counts as "live"
when the latest play is `periodKey` or the day before — so a streak that reached yesterday but
isn't continued today still counts (that's the "play today to keep it" nudge), but a full-day gap
resets it to 0. The server counts it in SQL, so only the totals are downloaded;
`gameStandings.test.ts` holds the query to `computeGameStreak`. Change both together. The query is
bounded by `STREAK_LOOKBACK_DAYS` (a longer real streak reports as the window length — fine for
a nudge). The client shows a 🔥 flame next to the title once it hits `STREAK_MIN_DAYS` (2). When
you add a new path that builds `GameStandings`, set `viewerStreak` (it's required) — usually
`loadViewerStreaksByGame(...).get(gameId) ?? 0`.

## Daily-play reminders use the latest token's timezone

Push installations live in `push_tokens`; account-level settings live in `notification_prefs`.
`POST /v1/me/push-token` moves an Expo token to the current user on re-registration and refreshes
`last_seen_at`. When a user has multiple installations, the most recently seen token supplies the
single canonical timezone for both `suggestedHour` and the `{ "job": "play-reminders" }` Lambda
invocation; delivery still targets all of that user's tokens. The job is Games-flag-gated, wraps its
opening query in `withDbRetry`, skips any user with a `game_score_credits.created_at` on their current local
date, and excludes anyone with `notification_prefs.last_reminded_at` in the past 20 hours (including
the repeated fall-back DST hour). Expo batches contain at most 100 tokens; each batch handles and
logs failures independently, successful batches advance `last_reminded_at`, and all collected
`DeviceNotRegistered` tickets are pruned after the loop. The spring-forward hour that does not exist
is intentionally skipped in v1. Delivery (chunking, ticket parsing, pruning) lives in
`lib/expoPush.ts` (`sendExpoPushMessages`), shared with the operator push route
(`POST /v1/admin/push/send`, `lib/adminPush.ts`) and the recipient push on a fresh directed
friend request, the requester's "accepted your friend request" push and the challenger's
"joined through your challenge" push (`lib/friendRequestPush.ts`: best-effort, 3s fetch cap,
never fails the route, all logged under category `friend_request`; `data.kind` =
`friend_request` (+ `url: highscore:///profile`), `friend_accepted`, `link_joined`, each with
`userId` and a `url`) and the nudge push (`lib/nudges.ts`,
`data: { kind: "nudge" | "challenge", userId, gameId, periodKey, url }` where `url` opens the
board). Every push carries a `data.kind` so the client can clear delivered ones by kind (the play
reminder's is `reminder`).

## Nudges: one rule set

`lib/nudges.ts` reads the sender once (`senderRules`: display name, and the limit:
`POKES_V2_DAILY_LIMIT`, none for an admin). The server picks the kind (the friend posted that
game that day → `poke`, otherwise `challenge`). A row is inserted `pushed = false`, **never
deleted** after the limit re-check (it is the recipient's inbox entry, so the allowance is spent
whether or not a push went out), and flipped to `true` only when Expo takes the push; a device
whose owner set `pokes_enabled = false` gets none. A sender with no score that day may still
**challenge** (the push body is then "Play it today and compare scores."); a poke needs the
sender's score (`not_played`). **Nothing about a send depends on the sender's device or
notifications** (operator call, Dec 2026): the `sender_unreachable` refusal is gone and no
sender token is read. `canSend` stays on `GameNudgeState` / `GamesNudgeAllowance`, always
`true`, because installed JS holds a send on `false` and the pinned 1.3.x schema requires the
field; don't remove it or make it conditional again. Only the recipient's tokens and
`pokes_enabled` decide the push. It re-counts after the insert and takes back the row that lost a race
past the limit. The response carries `kind` only, never whether a push went out. Tests:
`routes/v1/nudges.test.ts` (refusals, allowance, admin) and `routes/v1/pokesV2.test.ts` (kinds,
inbox, challenge menu, the `POKES_V2_LAUNCHED_AT` badge cutoff). `admin:merge-games` moves `game_nudges` rows with an in-place
`UPDATE`, so `kind` and `pushed` survive it.
A sandbox DB can contain production device tokens. With `STAGE=local`, the sender strips device
tokens and posts copy plus recipient ID to the loopback recorder. Only HTTP on `127.0.0.1` is
allowed and redirects fail. Niteshift starts the recorder without a preview port. See
`docs/push-runbook.md` for the private capture file and local startup command.

## User flags: a plain replace, except the inbox card's

`PUT /v1/users/me/flags/:key` replaces the stored value. The one exception is
`push.poke-alerts-invite` (`writePokeAlertsInviteFlag` in `lib/userFlags.ts`). HighScore's
inbox card writes it when it is seen and again when it is answered, as two unordered
requests and from any device, so that key is merged while its row is held
(`mergePokeAlertsInviteFlag`, `@workshop/shared/userFlags`): a seen write never replaces
an answer and the seen count never goes down. The response's `value` is what is stored.
Before the merge, a seen write that arrived after a quick X erased the dismissal and the
card came back. Merge another key only if two of its writes can race; `user-flags.test.ts`
pins both the merge and the plain replace.

## The pokes notice audience (`GET /v1/me/pokes-notice`, temporary)

HighScore's Games home tells players the old rule stopped that pokes and challenges no
longer need notifications. `lib/pokesNotice.ts` decides who, in one statement, and returns
only `{ show }`:

- a `user_activity_days` row with `client = 'highscore'`, `platform = 'ios'` and
  `day < '2026-12-24'` (`POKES_NOTICE_CUTOFF_DAY`, a fixed UTC day, never "N days ago": an
  account that first opens HighScore for iOS on or after it never ages in, and Workshop or
  web activity does not count),
- no `push_tokens` row for the account, and
- no `user_flags` row under `games.pokes-without-notifications-notice` (the app writes it
  only on a close, so any value means dismissed; a plain replace is safe).

An impersonated session gets `show: false` without the read, and activity days are never
written for impersonated requests, so an admin cannot put an account in the audience. The
app adds the device's own permission check and asks only from a device with notifications
off, which keeps the token lookup off every other request; don't fold it into the flags
read or the games list. Activity days carry a platform only from 2026-10-29 (earlier,
backfilled days are `unknown`), so an account last on iOS before then is not in the
audience. Never replace the rule with a list of people. An older server
has no route (404) and the app shows nothing. `pokes-notice.test.ts` pins each clause.
Owner: operator. Remove the route, the rule and the app's notice together when the operator
says the audience has seen it.

## Activation milestones (`user_milestones`, `lib/milestones.ts`)

One row per (user, key) for the first time a user reached a day-1 milestone; the admin "2-3-1"
cohort table (`lib/adminActivation.ts`) reads it. Keys are `MILESTONE_KEYS`
(`@workshop/shared/constants`). Insert-only: every writer is one `INSERT … SELECT … ON CONFLICT
DO NOTHING`, so `reached_at` is the first time and a repeat is free of side effects; writers
swallow and log (`milestone write failed`) so instrumentation never fails the action. `context`
is `{ signup_source, client, platform, app_version, by_self }` from the request (`by_self:
false` = the other side of a new friendship, client unknown) or `{ …, backfilled: true }`.

| Key                                           | Written by                                                                                                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `first_friend` / `second_friend`              | `addFriendship` (`lib/friends.ts`), for both people, from their current edge count; the challenge-link join calls `recordFriendMilestones` itself after its transaction |
| `first_game` / `third_game`                   | `addToMyGames` (`lib/userGames.ts`) on a new row, from the current game count                                                                                           |
| `first_score` / `first_share_extension_score` | `afterScorePosted` in `lib/scoreWrite.ts`                                                                                                                               |
| `push_granted`                                | `POST /v1/me/push-token`                                                                                                                                                |
| `reminders_enabled`                           | `PUT /v1/me/notification-prefs` with `playReminderEnabled: true`                                                                                                        |
| `share_setup_completed`                       | `PUT /v1/users/me/flags/games.share-sheet-announcement` with a `completedAt`                                                                                            |

**First friend, first game and first score ping `#highscore-usage`** (`kind: "milestone"`,
`notifyMilestone` in `lib/opsNotifications.ts`): the writers insert with `RETURNING key` and ping
only for a row they newly inserted, so each fires once per user, naming the friend or the game and
how long after signup. Backfilled rows never ping. Because the ping does a `getDb()` lookup, never
call these writers inside a transaction (the challenge-link join already calls them after commit).

**What a stalled new user did** is `ops:user-trail` (`scripts/user-trail.ts`, `lib/userTrail.ts`,
read-only): `<user id | email>` or `--stalled [--days=14]` prints, timed from signup, every row the
user wrote (games, scores, friendships, requests, push prompt answers, flags, feedback, pokes,
links, milestones) merged with their API requests from the CloudWatch request log (`--no-logs` to
skip; the signup request itself has no `user_id`). "Stalled" uses the activation table's window:
first friend, game or score missing in the first 24h. Output names real users; keep it out of PRs.

**If you add a new way to reach a milestone, write the row there** (a new friendship path that
skips `addFriendship`, a new score write, a new token or prefs writer), or the cohort table
undercounts silently. A new key goes in `MILESTONE_KEYS`, a writer, and a backfill. Migration
`0066` backfilled history from `friendships`, `user_games`, `game_scores`, `user_flags`,
`push_tokens` and `notification_prefs`; second friend / third game come from edges and games
that still exist, `push_granted` from unpruned tokens, `reminders_enabled` from the pre-prompt's
`turn_on` time else the first token. `push_prompt_events` (same migration) is the HighScore
push-permission funnel: `POST /v1/telemetry/push-prompt` (`{ stage, trigger }`,
`PUSH_PROMPT_STAGES` / `PUSH_PROMPT_TRIGGERS`) logs `client_push_prompt` and inserts a row
(not while impersonating).

## Lists and items are soft-deleted via `archived_at`

`DELETE /v1/lists/:id` (owner-only) and `DELETE /v1/items/:id` set the row's
`archived_at`; `POST /v1/items/:id/unarchive` restores an item (its own middleware,
`requireItemMemberIncludingArchived`, still 404s a deleted parent list). **Every read path must
filter `archived_at IS NULL`** — `requireListMember` / `requireItemMember` 404 archived
rows, `GET /v1/lists` filters lists, item reads filter both item and parent list, the
activity feed joins through both, and the public invite preview/accept check the same.
When you add a new query touching `lists` or `items`, add the same filter. Action events
are `list_archived` / `item_archived` (legacy `item_deleted` is kept in the enum for old
rows). For album-shelf items the partial unique index on `(list_id, spotifyAlbumId)`
includes archived rows, so a refresh won't resurface an album the user archived.

## Per-(list, viewer) presentation state lives on `list_members`

`pinned_at`, `archived_at`, `muted_at` columns (NULL = not set). `last_read_at` for
unread-count derivation lives in the older `user_activity_reads` table — don't
duplicate it. `GET /v1/lists` joins both into `ListSummary`. Endpoints follow
`POST /v1/lists/:id/{pin,archive,mute,read}` to set + `DELETE` to clear; `read` is
one-way (no inverse semantic). Don't confuse this per-viewer `archived_at` with the
global soft-delete `archived_at` on `lists` / `items` above.

## Unread count is server-authored

The home bell badge is `sum(list.unreadCount across non-muted lists)` from
`ListSummary`. Don't reintroduce a client-side cutoff-against-`getActivityLastViewedAt`
derivation — it has no per-list granularity, and a single `/activity` visit clears
everything.

## Saved views are a separate list-scoped router (`routes/v1/views.ts`)

Saved views (spec §2.3 — named, stored tag filters) live in their own `listViewRoutes`
router mounted at `/v1/lists` alongside `memberRoutes` / `listScoresRoutes`, **not** inside
`lists.ts`. Routes: `GET/POST/PATCH/DELETE /v1/lists/:id/views[/:viewId]`; `requireListMember`
reads the list `:id`, so the `:viewId` uuid is re-validated inside the handler. They're
**shared per-list, not per-viewer** (unlike `list_members` view-state above): any member
creates (membership is the only gate, no capability), but `canMutateView` restricts PATCH +
DELETE to the view's `created_by` **or** the list owner. `created_by` is `ON DELETE SET NULL`
so a departed author's shared view survives. `config` is jsonb `{ tags, sort? }`; `config.tags`
is normalized with the **same** trim/lowercase/collapse/dedupe/≤40-char rules as item tags —
that zod `tagSchema` is duplicated from `items.ts` (kept local to avoid a cross-file import),
so if you change tag normalization, change it in both. Not module-gated — works on any list,
like tags. `position` is assigned `max+1` on create for strip ordering.

## CORS lives in Hono — and the allowed-origin list is a whitelist

Single source of truth: `cors()` in `src/app.ts`. API Gateway intentionally has **no**
`cors_configuration` block so OPTIONS preflights fall through to Lambda and Hono
answers them — that's the only place dynamic origin matching (Cloudflare Pages branch
previews) can happen.

When adding a new HTTP verb, also update `apiRequest`'s `method` union in
`packages/api-client/src/api.ts`. When allowing a new web origin, add it to
`STATIC_ALLOWED_ORIGINS` (or `ALLOWED_ORIGIN_PATTERNS` for wildcards) in `src/app.ts`.
**Never** widen to `*` with `credentials: true` — that reflects every origin and
defeats CORS as a defense against cross-site reads.

HighScore's entries (`https://highscore.live` + the `highscore(-<suffix>)?.pages.dev`
patterns) are pre-landed and inert until the client exists. The Pages project name isn't
chosen yet, so the pattern tolerates an optional suffix — **pin it to the exact project
once OP-7 creates it**, since `*.pages.dev` names are globally unique across Cloudflare
accounts and the tolerant form could match a stranger's similarly-named project.

Verify:

```bash
curl -X OPTIONS \
  -H "Origin: https://workshop-a2v.pages.dev" \
  -H "Access-Control-Request-Method: PUT" \
  <api>/v1/whatever -i
```

## Config + secrets

`src/lib/config.ts` validates env vars with zod and fails fast if anything is missing. In
prod, Terraform sets env vars on the Lambda function (`STAGE`, `DATABASE_URL`,
`SESSION_SECRET`, `APPLE_BUNDLE_ID`, `APPLE_SERVICES_ID`, `GOOGLE_IOS_CLIENT_ID`,
`GOOGLE_WEB_CLIENT_ID`, `TMDB_API_KEY`, `GOOGLE_BOOKS_API_KEY`, `LOG_LEVEL`). Locally,
`scripts/dev.sh` seeds `.env` from `.env.example` and generates a random
`SESSION_SECRET`.

**The four OAuth audience vars are comma-separated lists.** `APPLE_BUNDLE_ID` /
`APPLE_SERVICES_ID` / `GOOGLE_IOS_CLIENT_ID` / `GOOGLE_WEB_CLIENT_ID` all run through the
`csv` transform (trim, drop empties, de-dupe), so one backend can verify sign-in tokens
issued to more than one client app — Workshop (`dev.josh.workshop`) plus HighScore. A
single value with no comma yields a one-element list, i.e. unchanged behavior. Consume
them through `appleAudiences()` / `googleAudiences()` (never the raw config field) and
pass the whole array to `verifyIdentityToken`, which accepts a token whose `aud` matches
any entry. Adding an audience is an ops action — `aws ssm put-parameter --overwrite` +
Lambda env refresh — not a code or Terraform change.

## Lambda bundling

- `src/lambda.ts` is the handler — bundled by `scripts/bundle.mjs` (esbuild) into a
  single file.
- AWS SDK v3 stays external. The esbuild plugin exposes the installed packages' named
  exports as getters, so only the first use loads the runtime SDK. Use named imports and
  avoid creating clients at module scope. Keep SDK packages in devDependencies for the
  build. A new SDK symbol must also exist in Lambda's Node 24 runtime.
- `postgres` (the pg driver) is bundled because there's no built-in.
- A second entry, `dist/gameCodeWorker.cjs`, is the game-code sandbox's worker thread (see
  "Game code sandbox" above). Lambda starts warming it
  on the first API Gateway v2 `/v1/games` request when parsing is enabled. Starting it at
  module load makes the worker compete with S3 on cold image reads.
- A third file, `dist/resvg.wasm`, is the icon rasterizer's binary (`lib/iconRaster.ts`, root
  CLAUDE.md → game icons): copied from `@resvg/resvg-wasm`, located through an esbuild `define`
  like the worker, read on first use. `initWasm` may be called once per process, so nothing
  else may initialise resvg. `bundle.test.ts` checks the file ships.
- `dist/card-assets/` holds the preview cards' background, mark and font (`lib/cardAssets.ts`,
  used by `lib/challengeCard.ts` and `lib/textCard.ts`), copied from `apps/highscore/public`
  (the one source; from source the module reads them there). Only Inter 700 ships: the one card
  with a lighter second line is drawn ahead of time (`pnpm run og:default-card`). A new file the card draws goes in `CARD_ASSET_FILES` in
  `scripts/bundle.mjs`; `bundle.test.ts` checks they ship. Other SVG drawing goes through
  `rasterizeSvg` in `lib/iconRaster.ts`, which owns the one resvg instance.
- The build shells out to `zip`; the Niteshift sandbox image doesn't ship it
  (`apt-get install -y zip`). `--out-dir=<dir> --no-zip` builds without it.
- Measure both module load and the first invocation. Moving work into a request can lower
  Init Duration while increasing latency for the caller.

## Discord operator notifications: instant for action, a digest for everything else

`#workshop-admin` is for things a human may need to act on. **Instant pings:** `content_report`,
`user_blocked`, `vendor-alarm`, `refresh_replay_revoked`, `account_deleted`, `impersonation`,
`sessions_revoked`, `ownership_transferred`, `signup`, `parser_taught`, `score_spec_taught`,
`direction_changed`, `source_webhook`, `discord_bot_health`, `feedback_build` (the admin sent
feedback to a Niteshift task), `feedback` (in-app feedback: the
text is quoted with `quoteUserText`, which breaks `@` so user text cannot mention the channel;
use it for any new ping that quotes what a user typed). **Everything routine is counted once
a day instead:** `{ "job": "daily-digest" }` (`jobs/dailyDigest.ts`, 12:02 UTC, riding the 12:01 rollup wake,
`infra/daily_digest.tf`) reads game adds, friendships, first scores, first friends after signup
and list activity from their own tables, feedback received and conversations due in the admin inbox, plus the signup funnel (signups, how many scored, and
30-day signups that never scored) and HighScore active users. Its active-user query repeats the
action set of `actionRows` in `lib/adminAnalytics.ts`, on the Eastern day: **a new user action
goes in both.** It returns one row of counts and sends the message last, because a thrown async
invocation is retried by Lambda and a retry after a delivered digest would post it twice. Don't add
a ping for a routine event: add a count to the digest. **Every scheduled job goes through
`runJob`** (`jobs/runJob.ts`, wired in `lambda.ts`): a failure is one `job failed` log line, which
`infra/backend_alarms.tf` turns into a ping, and it does not rethrow, because Lambda re-runs a
failed async invocation up to twice. A job that swallows its own failure logs `job failed` itself.
`{ "job": "neon-quota" }` (`jobs/neonQuota.ts`) warns at 70%, 90% and on pace to pass Neon's
limits, once per period (`ops_alert_marks`). Returning sign-ins and friend requests
don't ping at all; they are the `sign-in` and `friend request sent` log lines.

`notifyDiscord` (`src/lib/discord.ts`) logs **every** outcome and resolves `true` only when Discord
accepted the message, so "a `#workshop-admin` message is missing" is triageable from CloudWatch
without guessing: `discord notify sent` (delivered), `discord notify non-2xx` / `discord notify
threw` (Discord rejected — retried once only when the first attempt provably didn't post:
429/500/502/503 or a connect failure; a timeout is never retried, since Discord may have accepted
it and webhooks have no idempotency key), or `discord notify skipped: webhook not configured` (the
`DISCORD_NOTIFY_WEBHOOK_URL` Lambda env is empty). `new signup` / `sign-in` are logged in
`routes/v1/auth.ts` before the notify. The dev auth route (`/v1/auth/dev`) is deliberately silent:
it's the sandbox/E2E auto-sign-in. **Every admin impersonation start pings** (`kind:
"impersonation"`); the signed session stores `impersonatorUserId`, `/v1/auth/me` reflects it, and
`/v1/auth/impersonation/stop` mints a normal original-account session again.

**Instant pings live in `src/lib/opsNotifications.ts`** — pure `build*Notification()` builders
(unit-tested in `opsNotifications.test.ts`, no DB / Discord) plus thin async `notify*` wrappers
that resolve human labels and call `notifyDiscord`. Every wrapper routes through `safeNotify`,
which swallows + logs failures so a missing/failed ping can never break the user action that
triggered it (the action has already committed by the time we ping). **Delivery is awaited, not
fire-and-forget** — the Lambda freezes its container the moment the (buffered) response resolves,
so an unawaited POST would be paused mid-flight and dropped when the container is reaped (see
`discord.ts` header). `safeNotify` short-circuits when no webhook is set, **before** resolving any
labels, so an unconfigured env (local dev) pays nothing.

**A 👋 signup ping says how they found the app** (`lib/signupAttribution.ts`). Apple/Google
sign-in bodies carry an optional `acquisition` (`SignupAcquisition` in `@workshop/shared`;
built client-side by `@workshop/api-client/signupAcquisition`): the friend-invite / play-link /
list-invite token the app stashed before bouncing a signed-out visitor through sign-in, plus on
web the first page load's cross-site referrer, pathname and `utm_*` (first touch, stashed at
module load in each app's root `_layout.tsx`). For a **brand-new** user only, the token resolves
to its owner and lands on `users.signup_source` / `referred_by_user_id` / `signup_context`
(write-once; `SIGNUP_SOURCES`); the ping reads `— invited by Philip (friend invite link)`,
`— via Philip's play link`, `— from news.ycombinator.com · utm_source=hn`, or says plainly
`no referral recorded (App Store / direct)`. An absent `acquisition` (pre-attribution OTA) leaves
the columns NULL and the ping says `app version predates attribution`; a rotated token keeps its
source with a NULL referrer (`…no longer resolves — inviter unknown`). The zod schema drops bad
fields one by one and the whole step is try/caught — attribution can never fail a sign-in. iOS has
no deferred deep linking: someone who taps an invite, installs from the App Store, then opens the
app arrives with no token, so their signup honestly reads `none`. For those, the **first
friendship within 24h of a signup with no recorded inviter** is the best remaining lead on who
brought them in; the daily digest counts it as "first friend after signup". The HighScore admin users tab shows the
recorded source in the user panel (`signupSourceLabel`), separate from the inferred invite tree.
`new signup` log lines carry `signupSource` / `referredByUserId` / `signupContext`.

**Every ping ends with the requesting client — `· HighScore · iOS 1.4.0`.** `notifyDiscord`
appends `describeRequestClient()` (`src/lib/requestContext.ts`), which reads
`X-Workshop-Client` / `X-Workshop-Platform` / `X-Workshop-App-Version` off an
`AsyncLocalStorage` store that the `requestLog` middleware enters for the lifetime of each
request — so `notify*` wrappers deep in `opsNotifications.ts` need no `c` threaded through.
A request with none of the three headers (inbound source webhooks, curl, crawlers) gets no
suffix; a pre-header client shows `unknown app`. Pass `withClient: false` for a message with
no human client behind it. If you spawn work outside the request's async chain
(`setTimeout`, a detached promise), the store is gone — resolve the label first.

**Use real Unicode emoji in ping text, never Discord `:shortcodes:`.** Discord renders
`:wave:` in-app but the iOS push notification preview shows the literal `:wave:` text.

```bash
AWS_PROFILE=workshop-prod ./scripts/logs.sh --since 720h --filter '?"new signup" ?"sign-in" ?"discord notify"' --no-follow
```

## Request analytics

`GET /v1/admin/analytics` (admin-only) counts distinct users who took an action over
1, 7 or 30 UTC days for DAU, WAU and MAU. The one-year view already groups activity
by week, so only daily views add a separate rolling WAU chart. See `actionRows` in
`lib/adminAnalytics.ts` for each app's qualifying actions. The version-adoption
chart alone uses `user_activity_days` (any request). The hardware chart
(`lib/adminHardware.ts`) reads `highscore_device_days`, which `jobs/deviceRollups.ts`
fills from the log beside the request rollups: successful signed-in requests, without
`impersonated` ones. Never query the log from a dashboard request. The CloudWatch log
below remains the source for request-level questions (latency, paths, errors).

Every Lambda request emits one structured JSON line (`kind: "request"`) with
`request_id`, `method`, `path`, `route`, `status`, `duration_ms`, `db_bytes` (what it read
from Postgres, see `db/egress.ts`), `user_id`, `impersonated` (only when an admin is acting as `user_id`), `client`,
`platform`, `app_version`, `ip`, `origin`, `referer`, `user_agent`. HighScore iOS can also report
`device_model`, `device_model_id` (a shared hardware model code) and `os_version`.
For per-model app versions, check the latest request for each model code. Older
clients omit these fields. Challenge-link tokens
in `path`, `referer` and the debug and error lines are logged as `:token` (`lib/logRedaction.ts`).
CloudWatch log group
`/aws/lambda/workshop-prod-api`, 365-day retention. Preset queries via
`scripts/log-analytics.sh` (e.g. `by-platform`, `top-paths`, `errors`, `slow`,
`user <user-id>`).
