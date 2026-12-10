# HighScore pokes v2: challenges, inbox, challenge links

Status: on for everyone (`POKES_V2_PUBLIC = true`). Owner: @joshlebed. The gate and the code
for the old behaviour are still in the tree; delete this file in the cleanup PR that removes
them, after moving anything still true into `CLAUDE.md`.

This is the agreed spec for one stack of PRs. It was settled with the operator question by
question; where it says **decided**, do not reopen it. Where a detail is not covered, choose
the smallest thing consistent with the rest and say so in your PR. The operator's first review
of the assembled stack (stack 10/11) changed some of it; those places say **changed in review**.

## What ships

1. A **challenge**: ask a friend who has not played a game today (or does not have it) to play it.
2. The **challenge menu**, opened by a poke button that replaces Play on a home card once you
   have posted, and that also sits on the game detail (there, posted or not).
3. **Poke hands** on friend rows on the home cards as well as the game detail.
4. An **inbox** for pokes and challenges, in the home header where the copy button was.
5. Friend requests and the friend count on a redesigned **You page**; the friends icon leaves
   the header.
6. A **challenge link** (`/c/:token`), one per game per day, with four landings.
7. **Game detail for a game you do not have**, with an Add button.
8. An **"Add more games" card** on home, and a new empty home.
9. Notification clearing (the launch prompt for push was removed 2026-12-08), and a setting for poke pushes.

Not in this work: pooled pokes, a Premium waitlist, an app icon badge, a new binary.

## Words

- **Poke**: sent to a friend who already posted that game that day. "Come and see the board."
- **Challenge**: sent to a friend who has not posted that game that day, whether or not they
  have the game. "Go and play it." The server decides which one a send is.
- **Challenge link**: the shareable `/c/:token` URL. Reaches people who are not friends or not
  on HighScore.
- Code, tables and routes keep `nudge` for in-app pokes and challenges (`game_nudges.kind`).
  Players never see the word nudge.

## The gate

`POKES_V2_PUBLIC` (`@workshop/shared/constants`) is `false` until the last PR in the stack.
Until then v2 is on for admins only. Two helpers, with exactly this content, so that parallel
branches that each add the file merge cleanly:

`apps/backend/src/lib/pokesV2.ts`

```ts
import { POKES_V2_PUBLIC } from "@workshop/shared/constants";
import { isAdminUser } from "./admin.js";

/**
 * Pokes v2 is admin-only until `POKES_V2_PUBLIC` is flipped
 * (docs/highscore-pokes-v2.md, "The gate").
 */
export function pokesV2Enabled(user: { email: string | null }): boolean {
  return POKES_V2_PUBLIC || isAdminUser(user);
}
```

`apps/highscore/src/lib/pokesV2.ts`

```ts
import { POKES_V2_PUBLIC } from "@workshop/shared/constants";
import { useAuth } from "../hooks/useAuth";

/**
 * Pokes v2 is admin-only until `POKES_V2_PUBLIC` is flipped
 * (docs/highscore-pokes-v2.md, "The gate"). An impersonated account is
 * the account, so an admin impersonating a player sees what that player sees.
 */
export function usePokesV2(): boolean {
  const { user } = useAuth();
  return POKES_V2_PUBLIC || !!user?.isAdmin;
}
```

If `isAdminUser`'s parameter type does not accept `{ email: string | null }`, adapt the
signature, and say so in your report so the other branch matches.

What is gated how:

| Thing                                                                                                                                                                                                                        | Rule until the switch                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| New home header, inbox, You page redesign, poke hands on home, the poke button and challenge menu, "Add more games" card, new empty home, launch prompt, notification clearing, poke-push setting, removal of invite-link UI | Shown only when `usePokesV2()` is true. The old UI stays for everyone else, untouched.                                                             |
| Sending a challenge, sending to a friend with no push, the 15-a-day allowance, minting a challenge link                                                                                                                      | Server allows only when `pokesV2Enabled(sender)`. Others keep today's rules (5 a day, both played, both have push).                                |
| `/c/:token` landings, the new-account flow behind them, game detail for a game you do not have                                                                                                                               | **Not gated by the viewer.** A link an admin mints must work for whoever opens it, including a brand-new account.                                  |
| Recording a nudge when the push fails, `kind`, inbox reads                                                                                                                                                                   | Always on. Harmless for old clients.                                                                                                               |
| Play links become request-only; friend invites use bounded instant joins                                                                                                                                                     | Server flips on `POKES_V2_PUBLIC` only. Friend invites share the challenge-link limits described below.                                            |
| Old JS in the wild (an app that has not reloaded since the OTA)                                                                                                                                                              | Every existing endpoint keeps accepting today's request shapes and returning today's fields. New fields are optional on the client (web persists). |

## Decisions

### Pokes and challenges

- **Decided.** One allowance: 15 a day per sender, pokes and challenges combined
  (`POKES_V2_DAILY_LIMIT`), counted per `period_key` as today. Admins stay unlimited.
- **Decided.** Once per friend per game per day, for either kind. Friends only. Blocks apply.
  Only a current day (`isNudgeablePeriod`).
- **Changed in review.** A **poke** needs the sender's score for that game that day
  (`not_played` otherwise). A **challenge** does not: a sender who has not posted can challenge
  a friend who has not either, and the push then invites instead of quoting a score. v1
  senders are unchanged (they must have posted).
- **Decided.** The sender must have push on (a `push_tokens` row). Web can never send.
- **Decided.** The recipient needs nothing. No device, or `pokes_enabled = false`, or Expo
  refusing the push: the row is still written (`pushed = false`) and shows in their inbox. The
  allowance is spent. The old `unreachable` and `push_failed` refusals are gone for v2 senders.
- **Changed in review.** The sender never learns whether the friend has notifications: the toast
  is always `You poked {name}` or `You challenged {name}`, and no response a client reads
  (`POST …/nudges`, the menu, the board, home) says whether a push went out or whether a friend
  has a device. `game_nudges.pushed` is still recorded, for the operator's digest only. v1
  senders keep today's `unreachable` refusal until the switch.
- **Decided.** A poke goes from a row hand. A challenge goes from the challenge menu.
- **Decided.** Out of pokes: the toast "You're out of pokes for today". Nothing about paying.
  **Changed in review:** the same phrase is the menu footer and the board footer on a spent
  day; row hands and menu icons are dimmed then (a tap still toasts), and a tap while that toast
  shows adds no second one.
- **Decided in review.** A lit hand or menu icon says what was sent: "Challenged {name}" or
  "Poked {name}" (the board and home carry `challengedUserIds` beside `nudgedUserIds`).
- **Decided in review.** A challenge sent inside the app opens the game with no banner (the
  banner is for challenge links only).

Push copy (title / body). `data.kind` is on every push so the client can clear them by kind.

| Push             | Title                                         | Body                                                                                                              | `data`                                                                                 |
| ---------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Poke             | `{name} poked you in {game}`                  | `Tap to see the leaderboard`                                                                                      | `kind: "nudge"`, `userId`, `gameId`, `periodKey`, `url` to the game detail for the day |
| Challenge        | `{name} challenged you to {game}`             | `{name} got {score}. Can you beat it?` (no score, or one nothing could read: `Play it today and compare scores.`) | `kind: "challenge"`, same fields                                                       |
| Friend request   | unchanged                                     | unchanged                                                                                                         | `kind: "friend_request"`, `userId`, and now `url: "highscore:///profile"`              |
| Request accepted | `{name} accepted your friend request`         | `See what they play`                                                                                              | `kind: "friend_accepted"`, `userId`, `url` to their profile                            |
| Joined by link   | `{name} joined through your {game} challenge` | `You're friends now`                                                                                              | `kind: "link_joined"`, `userId`, `gameId`, `url` to their profile                      |
| Play reminder    | unchanged                                     | unchanged                                                                                                         | add `kind: "reminder"`                                                                 |

`{score}` goes through `formatScoreValue`. Names fall back to "A friend".

### The challenge menu

A sheet. Title: **Challenge a friend**, with the game and what is left today on one line under
it (redesigned 2026-12-08; it was the game's name alone). A **"Send a link" row above the list** mints the challenge link and
hands it to the system share sheet (native) or copies it (web).

- It lists only friends who have **not** posted this game today. Friends who have are on the
  leaderboard and are poked from their rows.
- **One list, no section headers (changed in review).** Friends who have the game in My Games
  first, then friends who do not, each group sorted by how many days they posted **this game**
  in the last 30, then by how many days they posted **any game** in the last 30, then by name.
- The friends without the game show 20 people, then "Show all".
- **A search field above the list once it has more than 8 friends** (added 2026-12-09 from
  feedback). Quiet on purpose: a filled field with a magnifier and "Search friends", never
  focused on open, a clear button once there is text. It matches anywhere in the name (case and
  accents ignored), searches both groups past the 20-row cut, and keeps the list's height while
  typing so the sheet doesn't jump. Nobody matches: one line, "No friends match “…”".
- Each row's action is the **poke hand drawn as a button** (a 48x40 box, hand at 24; redesigned
  2026-12-08, it was a bare 16px grey hand): on the tap it becomes the same hand in the same place, yellow
  and with no button around it (the send is optimistic; a refused send puts the button back and toasts; a spinner shows only during push setup). No word, before or after the send. The labels for
  assistive tech stay "Challenge {name}" / "Challenge sent to {name}"; the whole row is the 44pt target.
- **A tap sends at once.** The row's hand lights and the sheet stays open, so several can be
  tapped. No confirm, no undo.
- It opens before you have posted too (from the game detail): the same list, and "Send a link"
  mints the link with no score ("Play {game} with me").
- The line under the title says how many are left today ("{game} · 12 left today"); an
  unlimited sender sees the game alone.
- A friend with no push is listed and treated like anyone else. After the send, the toast
  says `You challenged {name}` (or `You poked {name}`), whatever happened to the push.
- Nobody to list: say so in one line; "Send a link" is right above it.

### Where the buttons are

- **Home card.** Before you post today: Play, as today. After you post: the **poke button**
  takes Play's place and opens the challenge menu. Play again is on the game detail only. On a
  past day neither shows, as today.
- **Home rows.** Each friend's row on a home card gets a poke hand **just left of the score
  box** (changed in review; it was after it). One tap pokes. States as on the board today:
  available, sent (lit), spent. Your own row keeps an empty slot so the rows read the same.
- **Game detail (changed in review).** In My Games, on a current day: Play, the day picker,
  the **poke button whether or not you have posted** (it opens the challenge menu; the menu's
  link icon is the only place a challenge link is made), and Remove. No link icon and **no
  Copy** in the header. Row hands still appear only once you have posted (they are pokes, for
  people who played) and sit just left of the score box; your own row's edit pencil is the
  same small size, in the same place. A game outside My Games: the header's right side is
  **only Add** (no Play, no poke, no Copy, no day picker); after Add it is the normal header.
- **Home card, unchanged by that:** before you post today it shows Play, not the poke button.
- **Sizes.** Row hands and the board's edit pencil are 16, smaller than the other icons, with a
  full-size tap target (at least 44pt, by `hitSlop`). The poke button on a card or in the game
  detail header is **24 and grey** (`text.secondary`), the size and colour of the header's
  calendar and inbox icons (changed in review: it was pink, and 32 on a card). Play is
  unchanged.
- **A sender with no push taps a hand or a menu row.** A HighScore sheet first: "Pokes go
  both ways. Turn on notifications to send them." Turn on opens the iOS dialog. If iOS already
  says denied, the sheet's button opens Settings. Web keeps today's "get the iPhone app" toast.

### Inbox

- A full screen at `/inbox`. The home header icon shows the unread count.
- **One plain list (changed in review)**, newest first, for the last 7 days (`INBOX_DAYS`),
  received only, no section headers:
  - a poke: "{name} poked you in {game}"
  - a challenge: "{name} challenged you to {game}"
  - "{name} accepted your friend request"
  - "{name} joined through your {game} challenge"
- **Every row is the same compact shape (changed in review):** profile picture, the headline
  (how long ago, small and muted, at its end), a small icon for the kind (the poke hand, the
  lightning bolt, a person, a link), the caret. About 56pt a row. No scores, no "Played", no
  kind label, no Remove (the profile has Remove friend). The inbox read carries no scores.
- A poke or challenge row opens that game's detail for that day. The other two open the profile.
- **Unread** is rows newer than the last time the inbox was opened (`user_flags` key
  `inbox.opened`). Opening the inbox clears it. There is no per-row read state and no "New"
  marking on the screen.
- The count must not add a request to the home poll: carry it on a response home already makes.

### Home header and the You page

- Header, left to right: the wordmark; then **calendar, inbox, avatar** (the avatar stays at the far
  right, where it is today). Copy and friends are gone.
- The avatar carries the pending friend-request badge. It stays until each request is accepted
  or declined.
- "Copy today's scores" (the all-games recap) is **removed**. The per-game Copy on the game
  detail is **removed too** for v2 (changed in review): the poke button's menu is the one place a
  link is made.
- **The You page is redesigned**, not patched: clear visual hierarchy, easy to navigate, in the
  ruled (not boxed) style of the friend profile. It must show:
  - who you are (photo, name), editable as today
  - pending friend requests at the top, each with Accept and Decline
  - **how many friends you have**, as the way into the friends list
  - everything it has today (account, notifications, share sheet, blocked users, help, legal,
    admin group, sign out, delete account), regrouped
- The Friends screen (`/friends`) is reached from that count. It keeps the friends list and
  people you may know. It loses the inbound-requests section and the **invite link card**.
- **Decided.** The general friend invite link is retired. Nothing in v2 creates one.

### Challenge links

- One per (challenger, game, day): `challenge_links`. Minting needs no score. The score is
  read live when the link is opened, and shown only while the link's day is still current.
- **Never dead.** After its day it still opens the game with the challenger, on the current
  day, without the old score.
- **"Current" means the viewer's today (pre-ship review).** The app sends its local date and a
  link's day is current only when it equals it (`isChallengeDayCurrent`): a day behind is over,
  and a day ahead (the challenger is already past midnight) is a different puzzle. Either way the
  game opens on the viewer's today with the banner's no-score line. The preview card has no
  viewer and keeps the server's UTC today ±1.
- **Instant friendship, within limits (decided).** For 7 days after it is minted, and for its
  first 10 people, Add makes the friendship at once. After either limit, Add sends an ordinary
  friend request, and the landing is the challenger's profile summary plus the game. The button
  reads **Send friend request** and nothing explains it (changed in review). After any request
  (the landing, the new-account screen, the pinned score, the old-link landings): **Request
  sent** and nothing under it.
- Every instant join tells the challenger: a push and an inbox row, which opens the person's
  profile (Remove friend is there).
- A challenge link never adds the game by itself. The game detail has an Add button, and
  posting a score adds it, as today.
- A block either way: 404. Your own link: the game detail.
- Signup attribution: `challenge_link`.

The four landings:

| Who opens it           | What they get                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Friend, has the game   | The game detail for the link's day (today if that day is over), with the challenge banner.                                                                                                       |
| Friend, lacks the game | The same, in its "not in My Games" state: Add button, friends who play, today's scores.                                                                                                          |
| Account, not a friend  | A landing: the challenger's profile summary, the game, the score. **Add {name}**, **View profile**, **Go to {game}**.                                                                            |
| No account             | A public preview first (challenger's name and picture, the game, the score to beat, one button). Then sign-in, which keeps a line: "{name} challenged you to {game}". Then the new-account flow. |

The new-account flow, which is the whole onboarding for someone who arrives by link:

1. Display name (no explanatory line and no placeholder since the first review, for everyone).
2. One screen: "{name} challenged you to {game}. {score} to beat." One main button, **Add
   {name}**. A quiet **Not now**.
3. If Add made the friendship at once: one step listing **that friend's friends**, each with
   a Request button; Skip or Continue. Title "You're friends with {name}", line "Some more
   people you might know". Skipped when there is nobody to list, or when Add only sent a
   request.
4. The game detail for the challenge, in its "not in My Games" state, which pushes Add and Play.

The old "the sender's games" step is gone from every flow. An existing account that adds the
challenger through a link also gets step 3, then the game detail.

**Layout (changed in review).** The public preview, the new-account screen (step 2) and the
signed-in non-friend landing are one family: the picture, headline, game row and buttons sit
together as one block centred vertically, not content at the top and buttons pinned at the
bottom. The preview has no explainer sentence. Sign-in has no "Get HighScore for iPhone" card,
for everyone (Safari's Smart App Banner already does that job). Game icons are shown bare,
never on a framed or filled tile, everywhere pokes v2 draws one.

The existing onboarding beyond this is deliberately small. Home's "Add more games" card is where
a new player finds more games.

**Play links already sent.** From the switch, `/g/:token` resolves the sender and opens their profile (`/friends/<id>?via=<token>`), whose Add sends a request. Signed out: sign in first, then the profile. Already friends: the profile. Your own link: what the old flow does with it. A dead token: "Link not found" and a way home. Play, challenge and invite tokens all let the holder view the sender's profile; a block either way still 404s.

**Friend invitations.** Friends has one "Invite friends" button that copies a personal link, with no game attachment or service-specific sharing buttons. `/friends/accept/:token` previews the inviter before sign-in and returns there after signup. Add forms the friendship immediately within seven days and the first ten instant joins, using the challenge-link limits; otherwise it sends an ordinary request. Reset invalidates the previous token and starts a new window, but retains join history. Someone removed after an instant join cannot re-add themselves through another friend invite or challenge link from that sender. The preview and action say Add or Send friend request according to the server. Once connected, the optional people and games picker follows; nothing adds a game automatically. A pending request instead explains the wait and offers game discovery.

### Game detail for a game you do not have

Today `/games/:id` says "Game not found" unless the game is in My Games. In v2 it renders:

- the header with **only Add** on its right (changed in review: no Play, poke, Copy or day
  picker until the game is added)
- today's board (you and your friends who posted)
- one line for friends who have the game but have not posted today: "Also play: Sam, Riley +3"
- opened from a challenge: a one-line banner, "{name} challenged you. {score} to beat.", until
  you post
- opened from a challenge by someone who is not the challenger's friend: the challenger's one
  shared score pinned on top, marked as from the challenge, with an Add friend button

It opens from challenge links, challenge pushes and inbox rows, from game rows on a friend's
profile, and from rows in the Add game list (the row opens it; the Add button stays one tap).

### Home

- **"Add more games" card**, under the last game card, for everyone. While the player has
  fewer than 3 games: a compact box with the row of bare game icons and one **Add more games**
  button, no title or body (changed in review); one quiet row from 3 on. It opens Add game
  (`/games/add`).
- **Copy taste (changed in review, standing).** Where a new screen has a headline and a button,
  an explanatory sentence that only restates them is dropped. Do not add explanatory copy.
- **No games.** The same card at full size with nothing above it: the row of bare game icons
  and one **Add some games** button, nothing else (changed in review: no title, line or hint).
  A player with no friends and no games must have an obvious way into the catalog to start
  playing alone. The old
  onboarding screen (invite button, friends' games) goes.
- Home has no "people you may know" card. Friend suggestions are in the link flow's step 3
  and on the Friends screen.
- The share-sheet walkthrough and its card are unchanged.

### Push

- **Launch prompt: removed (2026-12-08, operator call).** It was a one-time sheet on the
  Games home ("Now you can poke people and invite friends") that asked for push, or was a
  what's-new note when push was already on. Nothing opens itself on launch now; push is asked
  at the first poke or first score. The `launch` funnel trigger and the
  `push.pokes-launch-prompt` flag remain only for stored rows.
- **Clearing.** Whenever the app comes to the front, and after you post a score, remove
  delivered notifications that are pokes, play reminders, or challenges you have played or
  that are from an earlier day. Keep unplayed challenges and friend requests.
  `expo-notifications` stays behind `src/lib/pushNotifications.ts`, the only door.
- **Setting.** Notifications gets a "Pokes and challenges" switch (`pokes_enabled`). Off stops
  the pushes; they still arrive in the inbox.
- The friend-request push now opens the You page.

## Data model

Migration `0071_pokes_v2` is already in this stack's first PR. **Do not add another migration
unless you must**; if you do, say so in your report, because two branches each adding one
collide in the drizzle journal.

| Change                                           | For                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------- |
| `game_nudges.kind` (`poke` \| `challenge`)       | Which it was. Old rows are `poke`.                                            |
| `game_nudges.pushed`                             | Whether a push was accepted. Only the operator's digest reads it.             |
| `notification_prefs.pokes_enabled`               | The setting.                                                                  |
| `challenge_links`                                | One per (challenger, game, day). `token`, origin columns.                     |
| `challenge_link_joins`                           | One per (link, user). `friendship_created` rows are the link's uses.          |
| `friendships.requested_by`, `friendships.source` | Who asked and how it formed, for "accepted your friend request" in the inbox. |

No table stores inbox rows: the inbox is a read over `game_nudges` (recipient index),
`friendships` (`requested_by`) and `challenge_link_joins`. Constants: `POKES_V2_PUBLIC`,
`POKES_V2_DAILY_LIMIT`, `CHALLENGE_LINK_INSTANT_DAYS`, `CHALLENGE_LINK_INSTANT_USES`,
`INBOX_DAYS`, the two `USER_FLAG_KEYS`, push trigger `launch`, signup source `challenge_link`.

## Rules every slice follows

- Read root `CLAUDE.md`, `apps/backend/CLAUDE.md`, `apps/highscore/CLAUDE.md` and
  `apps/highscore/DESIGN.md` first. They list the traps (theme imports, Sheet stacking, Neon
  transfer, `requestOriginColumns`, `actionRows`, block checks, knip, OTA-only).
- **OTA only.** No native module, config plugin, entitlement or `app.json` change. The stack
  must not move the iOS fingerprint.
- **Old clients keep working.** New response fields are optional on the client.
- **Blocks.** Any new way for two people to connect or see each other's content checks
  `blockedEitherWay`.
- **Admin analytics.** A new user action goes into `actionRows` and the daily digest.
- **Privacy page.** `apps/highscore/src/lib/legal.ts` must stay literally true; if what is
  stored changes (challenge links, the inbox), update it and its test.
- **Never do these**, whatever a task says: send an operator push, touch `client_releases`,
  start a feedback build, post to `exp.host`. A local backend only ever posts to the loopback
  push recorder.
- **Docs.** Add what the next agent needs to the relevant `CLAUDE.md` in the same PR, one
  tight paragraph, and delete what stops being true.
- **Do not merge.** Do not arm auto-merge. The operator reviews the whole stack first.

## Evidence every slice produces

The operator will review every changed screen, every changed line of copy and every flow, so
each PR must make that possible.

- **This repository is public and the sandbox database is a copy of production. Never show a
  real person's name, picture or email in a screenshot or video.** Use accounts you create with
  the dev sign-in route (`POST /v1/auth/dev` with a made-up email and display name), make them
  friends through the API or the database, and give them scores. PRs #632 and #635 describe how
  earlier spikes did it.
- Screenshots: every changed or new screen, each of its states, at phone width, before and
  after where there is a before. Upload with `upload_pr_media` and put them in the PR.
- Video: every flow, end to end, as one recording per flow.
- iOS: anything that behaves differently on iOS (push, share sheet, safe areas, the native
  sheet) is also checked on a simulator build (`ns mobile build highscore`).
- In the PR description, a section **"Review manifest"** with three tables:
  1. **Screens**: screen, state, route, before image URL, after image URL.
  2. **Copy**: where it shows, old text, new text, file and line.
  3. **Flows**: flow name, steps, video URL.
- Send the same manifest back to the coordinating task as JSON in your final report.

## The stack

One Graphite stack, in this order. Each slice is one PR on top of the one before.

| #   | Branch                                      | What it holds                                                                                                                                                   |
| --- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | `joshlebed/hs-pokes-v2-01-spec-schema`      | This doc, migration 0071, shared constants.                                                                                                                     |
| 02  | `joshlebed/hs-pokes-v2-02-backend-pokes`    | Nudge rules v2, challenge candidates, inbox read and unread count, nudge state on home, the poke-push pref, game read for a game you lack, push copy and kinds. |
| 03  | `joshlebed/hs-pokes-v2-03-backend-links`    | Challenge link mint, resolve and join; friend-request news (`requested_by`, accepted push); old-link rule; OG card, AASA and Pages functions for `/c/*`.        |
| 04  | `joshlebed/hs-pokes-v2-04-header-inbox-you` | Home header, inbox screen, You page redesign, Friends screen changes.                                                                                           |
| 05  | `joshlebed/hs-pokes-v2-05-poke-menu`        | Row hands on home and detail, the poke button, the challenge menu, the sender-without-push sheet.                                                               |
| 06  | `joshlebed/hs-pokes-v2-06-game-detail-home` | Game detail for a game you lack, the challenge banner and pinned score, "Add more games" card, the new empty home, the new entry points.                        |
| 07  | `joshlebed/hs-pokes-v2-07-link-landings`    | `/c/:token` preview and landing, sign-in context line, the new-account flow, old links as request landings, privacy copy.                                       |
| 08  | `joshlebed/hs-pokes-v2-08-push`             | Launch prompt, notification clearing, the Notifications setting.                                                                                                |
| 09  | `joshlebed/hs-pokes-v2-09-switch`           | `POKES_V2_PUBLIC = true`, and this doc folded into `CLAUDE.md`.                                                                                                 |

02 and 03 are built at the same time on top of 01, then put in line. 04 to 08 are built at the
same time on top of 03, then put in line. So a slice must keep to its own files where it can:

- 04 owns the header's right-hand cluster (move it into one component so the edit to
  `GamesHome.tsx` is small), the inbox, `EditProfile.tsx`, `FriendsHome.tsx`.
- 05 owns `StandingsCard.tsx`, the rows and header buttons of `GameBoard.tsx`, the new menu
  sheet, `src/games/lib/nudges.ts`, and the card props in `GamesHome.tsx`'s `renderCard`.
- 06 owns `GameBoard.tsx`'s "not in My Games" state, banner and pinned score (read the
  challenge from a `?challenge=<token>` route param), the list footer and empty state of
  `GamesHome.tsx`, `GamesOnboarding.tsx`, `AddGame.tsx` rows, `FriendProfile.tsx` game rows.
- 07 owns `app/c/`, `GameShareLanding.tsx`, `FriendAccept.tsx`, `PostAcceptPicker.tsx`,
  `sign-in.tsx`, the link parts of `app/_layout.tsx`, `inviteStash.ts`, `legal.ts`. It sends
  people to `/games/:id?date=…&challenge=<token>` and relies on 06 for what shows there.
- 08 owns `pushNotifications.ts`, `pushRegistration.ts`, `NotificationSettings.tsx`, the new
  launch prompt, and the push parts of `app/_layout.tsx`.

Use `gt` for every branch operation (`gt create`, `gt modify`, `gt submit --no-interactive`),
never `gt submit --publish`; mark the PR ready with `gh pr ready`.
