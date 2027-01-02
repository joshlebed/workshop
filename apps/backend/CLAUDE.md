# apps/backend: agent guide

One Hono app serves both clients, on Lambda (`src/lambda.ts`) and as a local Node server
(`src/server.ts`). This guide holds only what the code does not show. Product decisions for scores
are in the [score spec](../../docs/highscore-score-validation-spec.md), and the sandbox contract is
in the [gameCode README](src/lib/gameCode/README.md).

## Routes

- **Never put `use("*", requireAuth)` on a router mounted at bare `/v1`.** It would also gate every
  anonymous route registered after it, including the link previews that crawlers read. Attach it per
  route. `app.test.ts` checks the known anonymous routes.
- Routes under `/v1/games` inherit that router's flag gate, sunset and `requireAuth`. A public route
  needs its own mount, and the challenge-link mint must stay registered after `gameRoutes`. Register
  a literal path before `/:id`.
- **Wrap the first query of a route with no session in `withDbRetry`.** A failed connection is
  otherwise a slow 500. Signed-in routes are covered by the session check. `publicReads.test.ts`
  checks every public GET; wrap public writes yourself. Keep `connect_timeout` in `client.ts` in
  step with `attemptCostMs`, and the total under the 15 second Lambda limit.
- `optionalAuth` answers 401 to an expired bearer. Never treat it as anonymous: the client refreshes
  on that 401.
- CORS lives only in `src/app.ts`, since API Gateway passes preflights through. **Never allow `*`
  with credentials.** `check-architecture.mjs` compares the methods with the API client. The
  HighScore preview pattern still allows a name suffix, which could match a stranger's Pages
  project; `app.ts` has the TODO to pin it.
- Read OAuth audiences through `appleAudiences()` and `googleAudiences()`. Each is a list, one entry
  per client app.
- A signed S3 URL is a new address each time, so phones download the picture again. Send the bytes
  from a stable URL, and keep signatures out of payloads and logs. Delete a picture with
  `discardImage`, which also removes the small copy.

## Database

- From this directory, run `pnpm run db:generate --name=descriptive_name`, with no extra `--`, then
  `pnpm run db:migrate`. Commit the SQL, the snapshot and the journal. CI migrates before the code
  upload, so the old code must work with the new schema.
- Keep journal `when` values increasing (`check-drizzle-journal.mjs`) and never in the future. A
  future value silently blocks every later migration.
- **Each Lambda has one connection (`max: 1`). Keep it.** Code inside a transaction uses `tx` only.
  A `getDb()` there waits on itself. `check-architecture.mjs` sees direct calls; it cannot see one
  inside a helper, such as the milestone writers.
- `fetch_types` is off. A raw query that returns a new array type needs an entry in `ARRAY_TYPES`,
  or it arrives as a string.
- Use Drizzle `.insert()` in chunks for bulk writes. A raw `VALUES` list loses the type encoders and
  failed in production after passing in tests.
- **Filter `archived_at IS NULL` on lists, items and the parent list in every query.** The
  per-viewer `archived_at` on `list_members` is a different thing. Uniqueness checks for synced
  items do include archived rows, so a deleted one does not come back.
- Test database behavior on `createTestDb()` and sign in with `authHeaders`. Give each test its own
  people so it passes alone and shuffled.

## Device sessions

- Never store a raw refresh token. Browsers get it only as an HttpOnly cookie through the Pages
  proxy.
- **The previous refresh token is accepted for 10 seconds, or while the newer one has never been
  used.** The second case is a lost response: without it, a dropped reply signed people out. Any
  other reuse, or an older token, revokes the session.
- Keep the `X-Workshop-Session-Version: 2` negotiation and the legacy sign-in path. Removing them
  signs out old binaries. A managed access token must never mint a new refresh session.

## Installed clients

`src/legacyClients/` replays what released HighScore versions send. A failure there means an
installed app breaks, so make the change compatible. Change a pinned shape only when those binaries
are no longer supported. Freeze a new pair of files for the next release.

Keep old answers that installed code depends on: the play-link mint, the reaction endpoints,
`canSend: true` in nudge state, and the `legacy_game_lists_retired` refusal for new game lists.

## Logging and operator messages

- Log the whole error object, and never log share text, a thrown message from stored code, or a link
  token. `logRedaction.ts` covers challenge links and `via` only, so add a pattern for any other
  token.
- Instant Discord messages are for events the operator watches. **Count routine activity in the
  daily digest instead.** `discordChannels.ts` maps each kind to a channel.
- **Await a notification.** Lambda freezes after the response and drops unfinished work. Builders go
  through `safeNotify`, so a failed message never breaks the action that caused it. Do not retry a
  timeout, because Discord may have accepted it.
- Quote user text with `quoteUserText`, which stops mentions. Use Unicode emoji, since push previews
  show `:shortcodes:` as text.
- Work started outside the request's async chain loses the client label. Resolve it first.
- **Scheduled jobs go through `runJob`.** It does not rethrow, because Lambda would run the job
  again. Send a message last, so a retry cannot repeat it. A job that handles its own failure logs
  `job failed`, which the alarm watches.
- A new user action goes in both `actionRows` and the digest's active-user query.
- Dashboards read rollup tables. Never query CloudWatch from a dashboard request.
- Signup attribution must never fail a sign-in, and its columns are written once.

## Lambda bundle

- The AWS SDK stays external and loads on first use. Use named imports, create no client at module
  scope, and check that a new symbol exists in Lambda's Node 24 runtime.
- The bundle also ships the sandbox worker, `resvg.wasm` and the card assets (`bundle.test.ts`). Add
  a new card file to `CARD_ASSET_FILES`. Only `iconRaster.ts` may initialize resvg, once per
  process.
- The sandbox worker starts on the first `/v1/games` request. Starting it at module load competes
  with the first image read.
- Measure module load and the first request together. Moving work between them can look like a gain.
- The build needs `zip`. Use `--out-dir=<dir> --no-zip` without it.

## Identifying and adding games

- **Identify a URL with `identifyGameByUrl`, never `identifyGame`.** The looser name patterns
  claimed other sites: adding Le Mot opened Wordle.
- **List a game by the [catalog runbook](../../docs/catalog-ops-runbook.md)**: an
  `OFFICIAL_CATALOG_EXTRAS` entry with its stored parser and formatter. A new keyed registry game is
  rare: it also needs a seed migration, and `seed.test.ts` has to change.
- `findOrCreateGame` gives a registry game its code. A migration that inserts a game row must write
  `parse_code`, `format_code`, `code_version = 1` and the revision row itself.
- Do not edit `builtin.ts` for a shipped game. Migration `0043` must match it exactly
  (`seed.test.ts`), and the database is the source of truth.

## Stored game code

The code in `games.parse_code` and `format_code` is untrusted.

- **Run it only through `gameCode/runtime.ts`, in the worker thread.** QuickJS built-ins ignore its
  interrupt, so killing the worker is the only sure stop. Give it no host functions, no compiler and
  a fresh context per run.
- A change to the limits means measuring again. The two stack limits are sized together, and
  `--liftoff-only` keeps the first run inside the kill timer. Use `scripts/bench-game-code.mjs`.
- `runJob` lives in `@workshop/shared` because phones run it too. A change there alters what
  installed clients read until their next OTA. Keep the QuickJS packages on one version.
- **Keep `score`, `noResult` and `failed` distinct.** A loss is not a failure. Never fall back to
  the first number in the text.
- `sandbox_unavailable` says nothing about the code. Retry or keep the legacy reading, never reject
  the code for it. A post never waits on the sandbox beyond its budget.
- **Send phones only code that a person wrote or reviewed**, never `teach` code. A phone has no
  worker to kill, and one built-in froze for 15 seconds.
- Read the mode with `codeParsingModeFor`, `recognitionModeFor` and `teachModeFor`. All three flags
  default to `on`; `off` is the kill switch for everyone except Games beta accounts. Teaching also
  needs `GAME_CODE_PARSING` on.
- Return `scoreCodeFields(row)` with any score. A new score field on a friend's profile also goes in
  the Zod schema in `packages/api-client/src/friends.ts`, or it is stripped.
- Ranking is `rankEntries` in shared, used by server and client.
- Every write of a parser or formatter, and every operator direction change, adds its revision row
  in the same transaction. A direction change made in the app is only logged, as `direction_change`.
  A new path that writes `parse_code` also calls `recomputeAdjusted`.
- Editing a parser or formatter in the registry means adding a `scorecards.ts` entry, which the
  parity test then checks.

**`admin:game-code` and `rescore-game.ts` write unless you pass `--dry`. Run them with it first and
read the list.** The other scripts below are dry until `--apply`. Any write to production is the
operator's decision, even when the diff looks clean.

| Script                             | Use                                                      |
| ---------------------------------- | -------------------------------------------------------- |
| `admin:game-code`                  | Change or revert code; refuses unexplained score changes |
| `admin:handwritten-formatters`     | Install formatters from `handwritten.ts`                 |
| `admin:reformat-scores`            | Redraw stored summaries after a formatter change         |
| `admin:reread-scores`              | Re-read old rows; fix the game's code first              |
| `admin:game-direction`             | Change which way a game ranks                            |
| `scripts/rescore-game.ts`          | Re-read rows that the legacy parser wrote                |
| `scripts/compare-game-code.ts`     | Compare the legacy parser with stored code, read-only    |
| `scripts/eval-game-recognition.ts` | Measure before changing a threshold, prompt or Jev model |
| `ops:user-trail`                   | What one new user did                                    |

A game with no parse code turns every re-read row to `failed` and loses its number, so teach it
first or pass `--skip-untaught`. **Snapshots and reports hold real names and share text. Keep them
out of the repo and PRs.** Only `admin:reread-scores` has a `--public` report, and even that prints
the first line of each share.

## Writing scores

- `writeScoreIfCurrent` handles `expectedUpdatedAt`: omitted keeps the old unconditional write, null
  inserts only, and a time updates only that revision. Check before parsing and again in the write.
  A matching retry finishes missing side effects. Note edits do not move the revision.
- **Never write a `parse_status` without a `score_summary`**, unless the share has nothing to show.
  The client shows "Played".
- A legacy row with no status means "loss or unread". Never rank it as a loss.
- Rows that hold a player's own pick keep their value when the parser changes.

## Teaching a parser

- **Only `scores/candidates` and `parser/teach` may call the model.** A preview or post never does.
  Each call claims from the daily cap first (`claimTeachLlmCall`), which fails closed.
- A pick is a feature id. The server works out the value, and never takes one from the client or the
  model.
- The first teach is open to any signed-in user. Later corrections go through the gates in
  `acceptance.ts`, and only a `switch` may move another player's read score. The old `score-spec`
  route is admin-only once a game has a spec or code.
- An evaluation that ran out of time reports `unavailable`, never an accept. `teach.test.ts` pins
  the worst-case run count.
- `contract.ts` copies the README word for word. Keep the thousands-separator sentence.
- Run `gameTeach.live.test.ts` with `TEACH_LIVE=1` before changing a prompt or model. Read latency
  from the `teach_targets` and `parser_accept` log lines.

## Recognizing a game

- Recognition runs on posts, so its queries must stay on an index. Never filter `games` by an
  expression or scan a game's whole history.
- **Posting never depends on Jev.** It gets one attempt and null means no detection. Add no retries.
- A recognizer sent to a phone has no score text and covers only that player's My Games (operator
  rule). Bump `CACHE_VERSION` in the client's `localRecognition.ts` when its shape changes.
- Examples come from any player, blocked ones included, and are never returned. If they ever become
  visible, filter with `blockedEitherWay`.
- A user-added game outside My Games matches by link only. Its title is user text and must not claim
  other people's posts.

## Friends and links

- `lib/friends.ts` is the only writer of `friendships` (`check-architecture.mjs`).
- `friend_requests` holds two shapes: a reusable share link (`invitee_id` null) and a pending
  request between two people. Keep the null filter on link queries.
- **A play link never forms a friendship.** Friend invites and challenge links do so at once within
  their day and use limits. For someone removed after an instant join, either link only sends an
  ordinary request.
- A profile or discovery read answers 404 to a viewer with no relationship or mutual friend, so
  nobody can probe strangers. A valid `via` token opens a profile only. Games are visible there;
  scores are for friends only.
- A declined request tells the sender nothing.

## Posting together

`game_scores` has one owner per result. Use `game_score_credits` for each player's reading and
activity, and `game_score_players` for existence and streaks. Rank only `game_scores`.
`canViewScore` lets friends of any player see it, minus blocks. Keep the narrower audience for older
notes and replies. An invitation change locks the revision and leaves the score's time alone.

## Pushes and nudges

- Local sends go only to the loopback recorder. A sandbox database can hold real device tokens, so
  never point `EXPO_PUSH_URL` elsewhere. See the [push runbook](../../docs/push-runbook.md).
- Every push except the operator broadcast carries a `data.kind`, so the client can clear it. A
  failed push never fails its route.
- **A nudge never depends on the sender's device or notifications** (operator decision). Its
  response never says whether a push went out.
- A nudge row is the recipient's inbox entry. Keep it, unless it lost the race past the daily limit.
- Reminders use the timezone of the most recently seen device. They skip a player who already posted
  that day.
- A user flag write is a plain replace. `push.poke-alerts-invite` merges, because its two writes can
  race. Merge another key only for the same reason.
- `GET /v1/me/pokes-notice` is temporary. Its cutoff is a fixed day; never replace the rule with a
  list of people. Remove it with the app's notice when the operator says so.

## Activation milestones

Write the milestone in any new path that can reach one, or the cohort table undercounts. A new key
needs `MILESTONE_KEYS`, a writer and a backfill. Writers never fail the action, and they send a
Discord message, so call them after the transaction commits.

## Lists

Order rules and old-client shapes are in [list types](../../docs/list-types.md#order).

- Every insert either gives the row a position or leaves it null on purpose. Null means the sync
  inbox.
- The server owns the unread count. Do not rebuild it in a client.
- Saved views belong to the list, not the viewer. Only the creator or the list owner changes one.
- Letterboxd has no public write API, so "accept" records intent. Annotations are computed on read.
  A failed scrape keeps the old cache.

## Request log

Each request logs one `kind: "request"` line, kept for 365 days. Use `scripts/log-analytics.sh` for
presets and `./scripts/logs.sh --filter` for the rest. `impersonated` marks an admin acting as the
user.
