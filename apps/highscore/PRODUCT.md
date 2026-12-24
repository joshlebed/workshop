# Product

HighScore's product brief for design work. It restates decisions already approved
elsewhere; each section names its source. Visual rules live in `DESIGN.md` beside
this file. Change a source first, then update this brief to match.

## Register

product

## Users

Friends who play the same daily games (word, geography, trivia and logic puzzles) and
want to see how they did against each other. Most use is on an iPhone right after
finishing today's puzzle: paste or share the result, check the board, nudge a
friend who has not played yet. The web build at `highscore.live` serves people
who open a shared link before installing the app. Layouts adapt to phones, iPads and desktop windows.

Sources: [migration plan](../../docs/highscore-migration-plan.md) feature split,
[app guide](CLAUDE.md) "App Store release shape" and "Share flow".

## Product Purpose

Compete in daily games with your friends. HighScore owns the Games home, the
per-game standings, the game catalog, friends, play links and the native
score-share flow. Success: posting today's score takes one paste or share, and the
board tells you at a glance where you stand among people you know.

HighScore is a separate brand from Workshop.dev. It shares one backend, one account
and one friend graph with Workshop, but none of its branding. Visual changes here
must never reach Workshop users.

Sources: [migration plan](../../docs/highscore-migration-plan.md) §1 locked
decisions and §2 feature split, [account deletion decision](../../docs/decisions.md).

## Brand Personality

A dark arcade: playful, competitive, a little loud. Three words: lit, quick,
friendly. Loud only where it counts (a new high score, the leader, today), quiet
everywhere else. Copy is short, sentence case and plain. The pixel type is for the
wordmark, game names and score numerals; words people read are in Space Grotesk.

Source: [design brief](DESIGN.md) "Identity in one line" and "Typography".

## Anti-references

- Global leaderboards and strangers. Scores go to friends only, and the privacy
  page says there is no global leaderboard. The daily global best is not one: it is
  a single anonymous number per game and day, from players who opted in. Never add
  ranks, names, counts or an all-time record to it.
- Light mode, rounded soft cards, scanline overlays, confetti physics.
- Workshop's calm list aesthetic or any token imported from `@workshop/ui`.
- Notifications on launch or on a timer. The play reminder is offered after a post,
  once, and only when the person has not decided.

Sources: [app guide](CLAUDE.md) "App Review 1.0 (9) rejection fixes" and "Play
reminders", [design brief](DESIGN.md) "Do / don't quick check".

## Design Principles

1. **Posting never waits.** The Post button opens as soon as there is text. Checks
   are advice; a wrong reading is one tap to fix from the row.
2. **Friends, not the world.** Every board, link and suggestion runs through the
   friend graph. Blocks apply in both directions and report controls stay
   reachable.
3. **Celebration is earned.** Chartreuse marks something good that happened,
   yellow spotlights the leader or today, pink marks what you can tap.
4. **Links land in one step.** A play link or friend link previews the sender,
   forms the friendship and hands off home without a pending request.
5. **Old binaries keep working.** Installed apps get every OTA, so new behavior
   degrades on older runtimes instead of crashing them.

Sources: [app guide](CLAUDE.md) "Posting a score never waits on a round trip",
"Share flow", "Supported OTA runtimes" and "App Review 1.0 (9) rejection fixes",
[design brief](DESIGN.md) "Palette".

## Accessibility & Inclusion

WCAG 2.1 AA on the dark palette. Every tap target is at least 44pt. Color is never
the only signal: ranks, deltas and states also carry text or icons. Dark text sits
on neon fills. Motion is short and stepped, and new animation respects reduced
motion.
