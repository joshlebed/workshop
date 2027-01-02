# apps/highscore — coding agent guide

HighScore owns its complete frontend under `app/` and `src/games/`. Style, layout, branding, and
client behavior should be implemented locally so they cannot change Workshop users. Do not move
presentation code back into a shared package, with one exception the owner approved: the admin
charts and pull-to-refresh (see "Theme" below). `Button`, `Sheet`, `Toast`, `EmptyState` and the
link-preview images stay separate.

Shared boundaries are contracts and primitives only: `@workshop/api-client`, `@workshop/shared`
(`games`, `gameRegistry`, `gameRecognition`, `gameCodeSandbox`, `scoreParsing`, `summarySpec`), and
`@workshop/ui`.
Workshop has had no Games UI since 2026-11-06 (it only forwards old `/g/:token` links here).

## Design context

HighScore's briefs are [`PRODUCT.md`](PRODUCT.md) and [`DESIGN.md`](DESIGN.md) in this directory.
Before impeccable or other design work, run `node scripts/design-context.mjs highscore` from the
repo root. The vendored loader alone falls back to Workshop's root briefs.

## Theme (`src/theme/`) — the only source of visual tokens

HighScore is dark-only and app-themed per `DESIGN.md`. Every visual import — `tokens`, `Text`,
`Button`, `Card`, `Chip`, `Sheet`, `Avatar`, `IconButton`, `Screen`/`HomeHeader`, `EmptyState`,
`PullToRefresh`, `useToast`, `BarChart`, `PixelIcon` — comes from `src/theme`, never from
`@workshop/ui` (only its behaviour helpers may be imported: `haptics`, `confirm`,
`openExternalUrl`, `formatRelative`, `goBack`, the reorder constants, `GoogleSignInButton`, and
the `/clipboard` `/navigation` `/reorder` `/share` subpaths). `grep -rn "@workshop/ui" apps/highscore`
should list only those, plus the two theme files below.

**The charts (`BarChart`, `StackedAreaChart`, `HorizontalBars`) and `PullToRefresh` run code shared
with Workshop** from `@workshop/ui/charts` and `@workshop/ui/pull-to-refresh`
(`packages/ui/src/unthemed`). That code has no color, corner, typeface or spinner timing of its own:
`src/theme/charts.tsx` and `src/theme/PullToRefresh.tsx` pass HighScore's in as a `look`. Only those
files may import the subpaths; screens import from `src/theme`. To restyle a chart here, edit the
look. A change inside `unthemed` changes both apps on iOS, Android and web, so check both.
`scripts/check-architecture.mjs` enforces the list and keeps `unthemed` from importing a theme.

Gotchas:

- **Never put `fontWeight` on a HighScore `Text`.** Each Space Grotesk weight is its own
  registered family (`SpaceGrotesk_700Bold` etc. with `fontWeight: "400"`), so a `fontWeight`
  on top makes the browser synthesise a faux bold. Pick the variant that carries the weight or
  spread `bodyType("bold")` from `src/theme/type.ts`.
- **Press Start 2P is for three things only**: the wordmark (`variant="display"`), game names
  (`variant="game"`), score numerals (`variant="score"` / `scoreType(px)`). Everything else is
  Space Grotesk. `overline` is the small uppercase label (TODAY, YOU, turnout, FIX/EDIT).
- **Icons are pixelarticons path data inlined in `pixelIconPaths.ts`, drawn as plain `View`s**
  (`pixelIconRaster.ts` rasterizes the rectilinear `M/H/V/Z` paths onto the 24px grid). That
  predates the 1.2.0 binary, which preloads `react-native-svg` (see "Preloaded natives" below), so
  SVG is available to a feature PR — but switching the icon renderer is a design change, not a
  requirement. `package.json` still has no `icons:paths` script: `@expo/fingerprint` hashes
  `scripts`, so adding one cuts a new binary. Add a glyph with
  `node apps/highscore/scripts/pixel-icon-paths.mjs <name>` and paste the output; curves throw at
  raster time, so stay on the pixel grid. Sizes 16/24/32 only.
- `useColorScheme()` / `ThemeProvider` / light tokens are irrelevant here — static `tokens`.
- The brand mark (`BrandIcon`, `assets/`, app icon, splash, `public/index.html` chrome) is
  frozen: an external contractor owns the new mark. The pixel `HIGHSCORE` wordmark is type,
  not the mark.

Friends remain a shared product concept backed by the same graph and `@workshop/api-client/friends`,
but each app owns its screen implementation so either frontend can evolve independently.

The profile's Friends section reads `FriendProfileResponse.friends`: only accepted friends and self receive the list; mutuals, pending requests and link-vouched visitors receive null. Keep null/absent distinct from an empty list (older servers omit it). The server filters viewer blocks in both directions before the client counts rows; `avatarVersion` keeps pictures fresh without fetching missing ones. Listing someone never grants access to another hop of the graph.

HighScore friend lists use `games/components/FriendList` (shared request state) and `FriendRow` / `FriendAction` (presentation), including onboarding; incoming requests and the challenge picker reuse the row with their own actions. Names open profiles, Add sends a request and becomes Requested, and an incoming request offers Accept. Keep removal on individual profiles, not beside every friend; rows have no cards or navigation carets. Keep discovery rows stable after a send so onboarding does not disappear when its last suggestion is requested. The browser regression runs with `HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-friends` against the local backend.

**Every printed name opens that person's profile**, admin pages included: a name on its own is `src/components/ProfileName.tsx` (never inside another button Pressable: nested `<button>`s on web), an inline name is a nested `Text` with `onPress` (`AlsoPlayLine`), a row is `useOpenProfile()`. The real admin gets past the profile's anti-probe 404 (`GET /v1/friends/users/:id`) and sees what a stranger sees; everyone else still needs a friend, a mutual or a `via` link.

## Universal links claim the whole domain

The AASA (`functions/.well-known/apple-app-site-association.ts`) ends with a catch-all, so every
`highscore.live` path opens the app except `WEB_ONLY_PATHS` (the three App Store pages, `/api`,
`/og`, static files) and any link carrying `?noapp=1`. It was a path list until Dec 2026: iPhones
cache the file (fetched on install or update, then about weekly, with no way to invalidate), so
`/c/*` links opened Safari for days after that path was added. **A new web-only path (a Pages
Function directory, a file in `public/`, a page that must stay in the browser, a web sign-in
callback) needs a `WEB_ONLY_PATHS` entry before it ships**; `universalLinks.test.ts` fails for the
first two. A binary handed a path it has no screen for hits `app/+not-found.tsx`, which stashes the
link (`src/lib/unhandledLink.ts`, in memory, survives a sign-in) and goes home; `AuthGate` then
shows a toast that stays until dismissed (`useUnhandledLinkNotice`) offering "Open in browser",
which opens the same address in Safari (`Linking.openURL`; never an in-app browser sheet). The website is always the newest build, so there the
toast only says the page doesn't exist. Binaries below the oldest supported runtime never get
`+not-found` and show expo-router's "Unmatched Route" for an unknown path.

## Share flow

Shared links have two opening mechanisms: iOS Universal Links (the existing
`applinks:highscore.live` entitlement + deployed AASA) and server-rendered App Links
metadata in the Pages HTML for `/g/:token`, `/c/:token` and `/friends/accept/:token`. Meta browsers
may keep either link on the web; `OpenInAppCard/impl.web.tsx` then attempts the iOS
scheme once and keeps a real anchor for browsers requiring a tap. Never promise a
forced handoff: Messenger controls it. Keep the exact token in each native target,
cancel manual-open fallback timers when the page loses focus/visibility, and retain
the per-tab web choice across sign-in (`useInAppBrowserPrompt`) to avoid reopening
the app after “Continue in browser”. Desktop browser checks cannot prove the final
Messenger-to-installed-iOS-app transition; that requires an iPhone check.

Both link kinds converge after the friendship forms. `/friends/accept/:token`
(`FriendAccept.tsx`) previews the inviter and accepts the invite; `/g/:token`
(`GameShareLanding.tsx`) resolves the sharer and, for a non-friend, shows the same shape of
accept card whose "Add" sends `POST /v1/friends/requests` with `via: <play token>` — the backend
forms the edge at once (see apps/backend/CLAUDE.md). Both then render the shared
`friendAccept/PostAcceptPicker.tsx`, two steps: **People you both know** (the new friend's
friends from `GET /v1/friends/mutuals`, filtered by `mutualsVia`; Add = directed request,
skipped when empty) then **games** ranked across the new friend plus everyone just requested
(`GET /v1/games/discovery?users=…`; the single-friend `?friend=` form when nobody was
requested, which is the only form that reports `friendGameCount`), one-tap add / Add all, then
hand off to home. A play-link recipient never lands on a pending request anymore; the profile route keeps
its `?via=` vouch for the avatar tap and also passes `via` on its Add button.

**Challenge links (`/c/:token`, `src/games/screens/challengeLink/`) are not gated by the
viewer.** Rules are pure in `src/games/lib/challengeLanding.ts` (which landing, the day, the
Add label by `instant` / `requestPending`, old-link outcomes) and `inviteStash.ts`
(`pendingLinkRoute`). No account: a public preview (picture, name, game, "{score} to beat") with
one "Sign in to play" button (the preview, the new-account form and the non-friend landing are
one centred block, `CenteredPage` in `challengeLink/parts.tsx`; the friends step keeps the pinned
list page); the token is stashed and `/sign-in` shows `SignInChallengeLine`
("{name} challenged you to {game}", "See the challenge"). The challenger or a friend goes
straight to `/games/<id>?date=<day>&challenge=<token>` (no `challenge` for the challenger; the
link's day while current, else today; "Game detail for any game" below says what renders there). A
non-friend gets Add / Go to {game} / View profile (`via` = the token); past the link's limits
the button says "Send friend request", with no note (the button says it); after a request,
"Request sent" with nothing under it, here and on the pinned score. Add that formed the
friendship → `FriendsOfFriendStep` (the friend's friends, Request each; skipped when empty or
failed) → the game. AuthGate lets `/c/*` mount signed out; its resolver adds `?new=1` for an
account made within the hour, which is the landing's new-account form (Add, quiet Not now). Each
landing clears the other link stashes when it stashes its own (the link opened last wins);
precedence otherwise is friend invite > challenge > play link, as in signup attribution
(`acquisition.challengeLinkToken`). **An old play link (`/g/:token`) sends ordinary friend
requests** (`GameShareLanding.tsx`): it resolves the sender and replaces the route with their
profile (`/friends/<id>?via=<token>`; play, challenge and invite tokens all vouch,
`resolveVouchOwner`), whose Add sends a request; your own link goes home. Nothing mints play
links any more (the copy-scores recap is gone); `POST /v1/game-share` stays for old binaries. `/friends/accept/` keeps a public inviter preview through sign-in. The server's `instant` preview selects Add or Send friend request: friend invites use the same seven-day, ten-instant-join limits as challenge links. A pending response explains the wait and offers the catalog; an accepted response enters the optional people/game picker. No game is attached to an invite or added automatically. Its people step says "Some more
people you might know", like the challenge flow's. Verify with synthetic accounts: the
sim build's dev auto-sign-in is the operator's real account, and `/sign-in` crashes natively in
the sim build unless `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (public, in `eas.json`) is passed.

HighScore has no Workshop-style `/share` chooser — there is nothing to choose between, so
`_layout.tsx` sends the iOS share intent straight to `/share/pick-game` and `app/share/index.tsx`
renders the same `PickGame` screen. Every share affordance Workshop puts on its chooser has to live
on `PickGame` instead; a recognized share opens as the finished entry with **Post score** under it. `PickGame` re-runs `detectSharedScore` over the live paste-box draft rather than the frozen
route params, so a share the iOS sheet stripped to a bare referral URL (`isResultlessShare`) shows a
"paste your result" prompt that turns into a Post button as soon as the result is typed in.

**The three score composers share their parts** (Add score, the board's `ScoreComposer`, the
return-from-play `GameScorePasteSheet`):
`ResultField`, `ScoreCheckPanel` and `ScoreActions`, with `ScoreReading` top right. The result stays in
a sunken editable field. The unboxed note input sits beside a compact filled Post or Save button.
Keep both above the keyboard. Allow the button to wrap on narrow screens or with a long label.
Reserve speech bubbles for posted notes. On Add score,
tapping a game only says which game the text is from (so it still gets its score check); Post posts.

**A share is recognized and read on the device; the server confirms and stores.** The server
hands each account its recognizers (`GET /v1/games/recognizers`: per My Games game its URL, names, the
fingerprint of its stored scores, and — when the game's code has been reviewed — its parse
code; no score text) and `useGameRecognizers` keeps them in the device cache
(`src/lib/deviceCache`), read synchronously at first render and refreshed in the background
(30 min stale, and at once when My Games differs from the list they were built for). The Games
home mounts the hook to keep the cache warm. On `PickGame`, with no request:

1. `recognizeLocally` (`src/games/lib/localRecognition.ts`, pure + tested) names the game with
   the same steps 1–3 the server runs (`@workshop/shared/gameRecognition`).
2. `useLocalScoreRead` runs that game's parse code in QuickJS (`src/games/lib/scoreEngine.ts`:
   the server's `runJob` from `@workshop/shared/gameCodeSandbox` on the plain-JS QuickJS build,
   required lazily) and `useScoreCheck` shows the reading until the server's dry run arrives —
   and instead of it when it is late or fails (`resolveScoreCheck`'s `localRead`).

Fallbacks, each the behaviour from before: no recognizers yet, a text the device cannot place,
or any game not in My Games (the device is never given anything about those) →
`POST /v1/games/score-preview` (server recognition + reading); a game with no parse
code on the device (untaught, or model-written and not yet reviewed) or a text its code cannot
read → the entry is up at once and the score comes from that game's `scores/preview`. The
preview still goes out in every case (wrong-game check, same-text warning, picker chips) and
its reading replaces the device's; a post is parsed by the server whatever was on screen. On a
cold start the check runs on the device reading alone until a games list says whether teach is
on (`scoreCheckAvailable`). **Never add a second parser implementation here** — the device's
reading is trustworthy only because it is the server's code on the server's engine version.
The cache holds one account's set (`userId` inside the entry), is dropped on sign-out, and is
ignored once `capabilities.recognition` is known to be off.

Share-panel adoption observability: the `_layout.tsx` redirect appends `via=share-extension`, and
`PickGame` maps that to `entrySource: "share_extension"` on the score upsert (all other paste surfaces
send `"paste"`); the redirect also reports the intent snapshot to the log-only
`POST /v1/telemetry/share-intent` (`src/api/telemetry.ts`). Keep the `via` param if you touch the
redirect — it's the only thing distinguishing a share-sheet post from a manual paste, and the
backend derives the durable `user_flags` adoption marker from it (see root CLAUDE.md).

Discoverability: share-sheet setup is an onboarding step timed to the first game. The first
time a signed-in account lands on the Games home with **at least one game** and no share-setup
history, `ShareAnnouncementCard` pushes the `/share-setup` walkthrough itself (`useShareAnnouncement().autoOpen`, inside a `useFocusEffect` so
it never fights a deep-link or share-intent redirect — an invite or play link finishes first and
the walkthrough opens when that flow hands off to home with a game added; an empty home — the "Add more games" hero — shows neither the walkthrough
nor the card) and stamps
`onboardedAt` on the
`games.share-sheet-announcement` flag so it happens once per account. Skipping it (X) leaves the
announcement card on the home as the reminder; only the card's X (`dismissedAt`) or finishing the
walkthrough (`completedAt`) retires the card. Rules in `src/lib/shareOnboarding.ts` (hidden while
flags load, hidden once already-adopted via `games.share-extension-score`); the walkthrough is
`src/screens/ShareSetupWalkthrough.tsx` and the persistent entry is the "Share sheet" row in
Profile → Account. **Both entry points are iOS only** (`SHARE_SETUP_SUPPORTED`); the route itself
renders anywhere.
`SHARE_SETUP_ENABLED` is the kill switch for both entry points. Each "how" step shows a screenshot of the real iOS 26 share sheet
(`assets/share-setup/*.png`) with the control to tap ringed — rings are fractions of the image in
`SHARE_WALKTHROUGH_STEPS`, so re-cropping an image means re-measuring its ring. **Capture them at
3x from a rented simulator with `lim ios record start --quality 10`** and pull stills with
`ffmpeg -ss <t> -i rec.mp4 -frames:v 1` — quality 10 records the native 1206×2622, while
`lim ios screenshot` is 1x (402×874) and default-quality recordings are 1.5x. Crops are the 1x
regions ×3 (share-row `1146:1050:30:1524`, the other two `1206:720:0:210`); each sheet's outer
corners are filled with the canvas colour, and share-row's glass band above the app row is
desaturated so the button behind the sheet doesn't tint it. The last step opens a practice page
in Safari (`SHARE_PRACTICE_URL` → `public/share-test.html`, whose Share button shares
`SHARE_PRACTICE_TEXT` — the page and the constant must carry the same string). Tapping HighScore
in that sheet hands the text to `_layout.tsx`, which routes it to `/share-setup?tested=1`
("You're set", completion saved right then), never the score picker; coming back without it
shows "Is HighScore at the front of the row?". **Never put the practice share back inside the
app** (`Share.share`): a share to our own extension from inside HighScore can leave the
extension's sheet up over the screen (expo-share-intent #231) — clear on a device, so "You're
set" showed through while Done / X were dead — and JS cannot dismiss it (an RN `Modal` host, a
`transparentModal` route host and `excludedActivityTypes` were all tried). The simulator does
not deliver a share from Safari to the app (the app opens, the payload never arrives), so the
"You're set" arrival is only checkable there with `lim ios open-url 'highscore://share-setup?tested=1'`;
the real hand-off needs a device. 1.3.0+ also fixes the extension itself
(`patches/expo-share-intent.patch`, see `apps/workshop/CLAUDE.md`).
Dismiss/complete state is the server-side
`games.share-sheet-announcement` user flag — never a local storage key, so reinstalls and second
devices don't re-blast. **Merging the announcement PR is the blast** — OTA ships about 2 minutes after merge.

## Public pages (`/support`, `/privacy`, `/terms`)

All three routes render with no session. `src/lib/publicRoutes.ts` is the single source of truth, and
`AuthGate` in `app/_layout.tsx` consults `isPublicRoute` before every redirect **and** before the
loading / "can't connect" interstitials — a public page has to resolve even when the API is
unreachable. The first two URL literals are registered in App Store Connect (support URL + privacy policy
URL) and `/terms` is the EULA the sign-in screen links to (Guideline 1.2), so renaming any is
a metadata change, not a refactor. Copy lives in `src/lib/legal.ts` and
is pinned by `legal.test.ts`: every claim there about what HighScore stores, how long it keeps it,
and what it never does must stay literally true of the shipped app. The screens are thin wrappers
over `src/screens/legal/LegalScreen.tsx`. The AASA (`functions/.well-known/`) excludes them (`WEB_ONLY_PATHS`),
so iOS leaves these in the browser where a reviewer expects them.

## App Review 1.0 (9) rejection fixes — don't regress

- **Guideline 4 (Sign in with Apple artwork):** the Apple button is the system
  `AppleAuthenticationButton` in `src/components/AppleSignInButton/impl.tsx` (web variant beside
  it). Never swap it back to the styled `Button` — Apple checks the logo is theirs.
- **Guideline 5.1.2 (consent before uploading scores):** the sign-in legal line and the paste
  sheet caption both say scores are uploaded and shown to friends; the privacy page says the same
  and that there is no global leaderboard. `legal.test.ts` pins those sentences.
- **Guideline 1.2 (UGC):** `/terms` EULA, Report (profile page + long-press a friend's score on
  the per-game board → `ReportSheet`), Block (profile page; unblock on the You page → Blocked
  users). Emoji reactions were removed from the HighScore client; the backend reaction
  endpoints stay for old binaries. Backend + operator side:
  `docs/moderation-runbook.md`.

## Account deletion

The App Store Review Guideline 5.1.1(v) control lives in the **Danger zone** at the bottom of
the Profile page (`/profile`, `src/screens/YouPage.tsx`): `DeleteAccountSection` in
`src/screens/ProfileRows.tsx`. Rules live in
`src/lib/accountDeletion.ts`, not the component, so they're testable without a renderer: the
two-tap `nextDeletionStep` machine, the impersonation/signed-out guard, the consequences copy,
and `runAccountDeletion` — which clears stored credentials **only** after the server confirms.
A failed request must leave the session untouched and say the account still exists; never show
success for a request that didn't happen. The copy names the shared Workshop.dev account out
loud because deleting here really does delete there (one `users` row, see
`apps/backend/src/lib/accountDeletion.ts`). `src/lib/legal.ts` describes this flow and is pinned
by `legal.test.ts` — if the behavior changes, that copy changes in the same PR.

## Home header, inbox, Profile page

Header: `src/components/HomeHeaderActions.tsx`, in this order: inbox → `/inbox`
with `inboxUnread` from the home's own games query (so no extra request), then the avatar →
`/profile` with the inbound-request badge, at the far right where it has always been. Inbox: `src/games/screens/Inbox.tsx`, rules and copy in the pure, tested
`src/games/lib/inbox.ts`. One plain list, newest first, every row the same ~56pt shape (picture,
13px headline with the 12px muted time at its end, the kind's 16 icon from `inboxKindIcon`: hand, `zap`, person, link, `message` for a team message, which opens its thread on `/feedback`; caret); no
sections, scores, labels or Remove (the one thing that may sit above the rows is the
notifications card, see "Play reminders"). After the first read made for this visit
(`isFetchedAfterMount`, never a cached one) it calls `POST /v1/inbox/opened` and writes
`inboxUnread: 0` into every cached games list so the badge clears without a refetch. A poke or
challenge row seeds `gamePreviewKey` (title, icon) before it navigates, so `GameBoard` draws its
header on the tap and fills in when My Games / `GET /v1/games/:id` land. The header
badges hang off their glyph (24 icon, 32 avatar), not the button, so both sit at the row's top
at the same height. The Profile page is `src/screens/YouPage.tsx` (`app/profile.tsx`): friend requests with
Accept/Decline at the top, the friend count as the way into `/friends`; its settings rows (admin,
blocked users, delete account) are `src/screens/ProfileRows.tsx`. Friends screen: `FriendsHome.tsx` keeps requests on You and puts `InviteFriends` at the top: one button copies the personal friend link, with a toast. No game attachments or share-option menus (operator choice). The stable link loads before the tap so Safari can copy inside the user gesture.

## Supported OTA runtimes

`supported-runtimes.json` next to `app.json` is the set of binary versions the OTA workflow
publishes to (see root CLAUDE.md → "Runtime-version policy"). Adding a native dependency means:
bump `version`, add it to the list, keep the older entries until a PR actually imports the new
module, then drop them in that PR. Never remove the current `version` from the list.

**1.3.0 (build 40) and 1.3.1 crash at launch on iOS ≤17** (dyld: `__from_native_exception_pointer`
missing from libc++; root CLAUDE.md → "Xcode 27 builds can reference iOS 18-only libc++ symbols").
Both were built with Nitro 0.35.9. 1.3.2 keeps 0.35.9 with the backported fix
(`patches/react-native-nitro-modules.patch`; 0.37.2 does not link under Xcode 27.2, see the root
CLAUDE.md), and is also a
full in-SDK dependency refresh (expo 58.1.3, RN 0.88.2 and every SDK satellite), so its JS is
built against newer natives than 1.3.0 / 1.3.1 have: both were dropped from the list in the same
PR and keep their last update until their users take 1.3.2.

**Shipping a JS fix to pre-1.3.0 binaries** (1.0.1 / 1.1.0 / 1.2.0, SDK 55): `main` is SDK 58 and
publishes only to SDK 58 binaries, so those runtimes are served from the maintenance branch
`joshlebed/hs-1.2-practice-in-safari` (branched from the last SDK 55 commit, with its own
three-entry `supported-runtimes.json`). Commit the fix there, then
`gh workflow run deploy-mobile-highscore.yml --ref joshlebed/hs-1.2-practice-in-safari` — the
workflow runs from that ref and publishes one update per runtime in that branch's list. Never
merge the branch into `main`; port the change to `main` separately. Web assets (`public/`, Pages
Functions) only deploy from `main`, so land those first. Verify on a simulator from that branch
with the `--xcode-version 26` build command it carries.

## Preloaded natives (1.2.0 binary)

The 1.2.0 binary ships native modules **no code imports yet**, so the features that need them can
ship by OTA instead of another App Review cycle: `expo-notifications` (push entitlement
`aps-environment: production`; `expo-background-task` was deliberately left out — its
`UIBackgroundModes` draw App Review questions with nothing using them), `expo-haptics`, `expo-image`, `expo-clipboard`, `expo-sharing` (plugin not applied:
its iOS share extension would collide with `expo-share-intent`), `expo-device`,
`expo-application`, `expo-store-review`, `expo-blur`, `expo-linear-gradient`,
`react-native-svg`, and `react-native-mmkv` (+ its required peer `react-native-nitro-modules`).
Expo packages are pinned exactly to a version inside the current SDK's `bundledNativeModules.json`
range (a `~` range once pulled newer patches that wanted a second `expo-constants` — check
`find node_modules -path '*/node_modules/expo-*/node_modules/expo-*'` is empty after a bump);
mmkv/nitro aren't in that map and are pinned exactly. Since 1.3.0 (SDK 58) every supported
runtime already carries all of these, so the "drop older runtimes" rule below only bites again
once a pre-1.3.0 runtime is re-added (it won't be). Rules:

- **Intentionally unused.** Each sits in knip's `ignoreDependencies` (`knip.jsonc`); remove it
  there in the PR that first imports it (the two with config plugins are already "used").
- **`react-native-mmkv` cannot be loaded in the 1.3.0 binary — don't import it.** Nitro's JSI
  bindings never install there (the error starts `Failed to install Nitro`), so evaluating
  the package throws on launch (found 2026-11-15 on a Release
  simulator build; fixing it needs a new binary). `src/lib/deviceCache/deviceCache.test.ts`
  fails if any source file loads it or `react-native-nitro-modules`. The small persistent
  cache that wanted it is `src/lib/deviceCache` instead: NSUserDefaults through React Native's
  core `Settings` on iOS, localStorage on web, synchronous, for data worth having at first
  render and cheap to lose (never credentials).
- **A `try/catch` around a lazy `require` does not make a native module optional.** Metro's
  `guardedLoadModule` catches a throwing module factory itself and calls
  `ErrorUtils.reportFatalError`, which kills a Release build before your `catch` runs (that is
  how the MMKV attempt crashed on launch). Only a check made _before_ the `require`,
  such as `requireOptionalNativeModule` in `src/clipboard/preferences.ts`, keeps a missing or
  broken native module from loading. Prove a first use on a simulator build (`ns mobile build highscore`), not on web.
- **A feature PR that first imports one of these must drop every older runtime from
  `supported-runtimes.json` in the same PR** — an OTA that imports a native module crashes a
  binary without it (`Cannot find native module …`). The one alternative is a **runtime gate**
  like `clipboard` in `src/clipboard/preferences.ts`: ask `requireOptionalNativeModule`, and use
  the module only when it answers. Then the older runtimes stay.
- **Any further native dep, config-plugin option, entitlement, or Info.plist key is another
  `version` bump + TestFlight build + App Review.** Silent/background push
  (`enableBackgroundRemoteNotifications` → `remote-notification` mode), notification sounds, and
  a custom notification icon are all plugin options and are deliberately left off.

## Crash reports (`src/lib/crashReport/`) — the only window into an iOS crash

There is no crash SDK (adding one is a native dep → new binary), so a crash used to leave no
trace: one before sign-in never reaches the API log. The recorder is OTA-only (RN's own
`ErrorUtils` + `deviceCache`), iOS Release only, and sends to the public, log-only
`POST /v1/client/crash-report` (`apps/backend/src/lib/clientCrashReports.ts`), which pings
`#highscore-alerts` as `client crash reported` (kind · iOS version · app version; the error text
stays in the log: `./scripts/logs.sh --since 1d --filter '"client crash reported"'`). Three
kinds: `fatal` (global handler; written to the device first, then sent, and RN's handler is
called after the send or 1.5s), `render` (the root `_layout.tsx` `ErrorBoundary`, which now shows
"Something went wrong / Try again" instead of a blank screen) and `incomplete_launch` (the last
launch started JS but AuthGate never committed: what a native crash after start looks like).
**`install.ts` must stay the first import of `app/_layout.tsx`**; anything evaluated before it
crashes unrecorded. A crash before JS starts (dyld, native init) is still invisible here: ask the
user for the `.ips` file (Settings → Privacy & Security → Analytics & Improvements → Analytics
Data) or check Xcode Organizer → Crashes.

## Play reminders (push) — `src/lib/pushNotifications.ts` is the only door

**`src/lib/pushNotifications.ts` is the only module that may load `expo-notifications`**, and it
does so with one lazy `require` inside `loadExpoNotifications()`, only on iOS or Android, inside
a try/catch (a throw = unsupported). Never add a top-level `import`/`import()` of it anywhere:
web has no native module for it. `import type` is fine.
`pushNotifications.test.ts` pins this (spy loader never called on web; a source scan fails if
any other file under `src/` or `app/` mentions the package). Web is always unsupported;
`__DEV__` web accepts `?fakePushSupported=1` (fake: permission undetermined → granted, no token).

- **Registration** (`src/lib/pushRegistration.ts`): `_layout.tsx` re-posts an already-granted
  token once per launch (`POST /v1/me/push-token`, device IANA zone — the reminder hour is
  interpreted in the latest token's zone server-side); never while impersonating. `signOut`
  DELETEs it best-effort (3s cap) before clearing credentials.
- **Reminder prompt moment**: never on launch, and never right after the inbox's notifications
  card (below). `useScoreWrite` (every post surface) calls `usePlayReminderOffer()`; `PlayReminderPrompt` shows once per session if supported, OS
  permission is `undetermined`, and `user_flags` `games.play-reminder-prompted` is unset. Any
  answer (incl. backdrop dismiss) writes the flag; we never re-ask automatically. "Turn on" →
  OS dialog (after the Sheet's `onClosed`) → token → `PUT` prefs at the stored hour else the
  server's `suggestedHour`. The sheet opens 1.2s after the post so it never stacks on the
  closing paste sheet.
- **Funnel telemetry**: every ask reports to `POST /v1/telemetry/push-prompt`
  (`reportPushPrompt`, `src/api/telemetry.ts`) for the admin push funnel — the pre-prompt
  reports `shown` / `accepted` / `declined` (trigger `post_score`); `enablePlayReminder` /
  `ensurePushRegistered` take the trigger (`post_score` | `settings` | `inbox`) and
  report `accepted` (triggers without an ask of ours; `post_score` and `inbox` report
  their own) plus `os_granted` / `os_denied`, only when the OS had not been asked yet. A new
  place that asks for push passes its own trigger (add it to `PUSH_PROMPT_TRIGGERS`; `poke`
  and `launch` stay there for stored rows and old JS).
- **Pokes and challenges.** There is no
  launch prompt: the one-time "Now you can poke people" sheet on the Games home was removed
  on 2026-12-08 (operator call; don't bring back a self-opening what's-new or push ask on
  launch). The `launch` push-prompt trigger and the `push.pokes-launch-prompt` user flag stay
  in `@workshop/shared/constants` for stored rows and clients on old JS. **Sending never
  needs the sender's notifications** (operator call, Dec 2026; see "Pokes and challenges
  client"), so nothing on a send path may read the permission, post a token or open an ask.
  **The one invitation is the inbox card** (`games/components/PokeAlertsInvite.tsx`, rules in
  the pure, tested `games/lib/pokeAlertsInvite.ts`): one line above the rows, "Get notified
  when friends poke or challenge you" with Turn on and an X, on an inbox visit whose fresh read
  found a poke or challenge newer than the last open. It needs a signed-in account that is not
  impersonated, a build with push (never web), an OS permission of `undetermined` (someone
  iOS already asked, granted or denied, never sees it; Notifications is their way back) and
  `pokesEnabled` not switched off. Turn on (the only thing that leads to the iOS dialog) and
  the X both write `{ choice, at }` to `user_flags` `push.poke-alerts-invite` and end it for
  the account on every device; a card only ever ignored counts its visits there and stops
  after `POKE_ALERTS_INVITE_MAX_VISITS` (3). Either answer takes the card away on the tap.
  The seen write and the answer are two requests nothing orders, and a second device can
  hold older flags, so the card decides only from flags read for the visit
  (`flagsReadForVisit`) and the server stores this one key through
  `mergePokeAlertsInviteFlag` (`@workshop/shared/userFlags`): a seen write never replaces
  an answer and the count never drops. Don't chain the two writes or decide from cached
  flags. Turn on registers the device and nothing else:
  it never touches the daily reminder or a preference and never opens Settings. **Never two
  asks in a row** (`src/lib/notificationAsks.ts`): the card and the post-score sheet each
  skip a session in which the other was shown and the day after the other's flag time. Don't
  turn the card into a sheet, mount it anywhere else, or re-ask on a timer. Web cannot show
  the card except through the `__DEV__` `?fakePushSupported=1` fake, which is how
  `HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-pokes` covers
  it and the first-tap send; the real dialog needs a simulator build. **Clearing**: on every foreground and every
  refresh of today's games list (`useClearNotificationsOnForeground` in `_layout.tsx`; native
  HighScore refetches only the home badges on foreground, see "Every way out of an account") and after
  every post (`useScoreWrite`), delivered `nudge` and `reminder` pushes are dismissed, and
  `challenge` ones whose game the player posted today (from the cached `GET /v1/games`, never a
  request) or whose `periodKey` is an earlier day; everything else stays
  (`src/lib/notificationClearing.ts`). Notifications → "Pokes and challenges" writes
  `pokesEnabled` alone, independent of the reminder.
- **The home notice (temporary).** Players the old rule stopped are told once, at the top of
  the Games home: "You can now send pokes and challenges without turning on notifications."
  (`games/components/PokesNotice.tsx`, `games/hooks/usePokesNotice.ts`, rules in the pure,
  tested `games/lib/pokesNotice.ts`). It informs and nothing else: its one control is the
  44pt close button, and it never asks for the permission, opens Settings or sits on a send
  path. Two answers must agree before it shows. `GET /v1/me/pokes-notice` says the account is
  in the audience (see apps/backend/CLAUDE.md; never a list of people), and this device's
  read-only `getPermissionStatus()` says notifications are off (`undetermined` or `denied`).
  Not known yet, unsupported, granted, a failed request, signed out, impersonating and the
  website all hide it, and only a device with notifications off makes the request. The close
  writes this device first (`deviceCache` `pokes-notice.dismissed`, so it is gone on the tap
  and through a reload with no connection) and then `user_flags`
  `games.pokes-without-notifications-notice` for every device, sent again on a later visit
  until the server has it; the device copy leaves with the account (`ACCOUNT_DEVICE_STATE`).
  **One announcement at a time:** while the notice is undecided or showing, `AppUpdateBanner`
  and the share-sheet card wait (`ShareAnnouncementCard`'s `held`), so the top never stacks
  or swaps. They also stay back for the rest of a session in which it was closed
  (`pokesNoticeHoldsOthers`): their close buttons sit where the notice's was, and on a
  simulator the share card arrived under the same finger, one more tap from being dismissed
  by accident. They return the next time the app opens. The dismissal is one
  module-level store, not component state: the website keeps a covered home mounted under a
  post's landing, and a close on one home must clear both. It sits above the list, outside the scroll, so a
  post still lands on its board. Web shows it only through the `__DEV__`
  `?fakePushSupported=1` fake (`highscore-pokes` e2e). Owner: operator. Remove the notice,
  the endpoint and its cutoff together when the operator says the audience has seen it; keep
  the flag key in `USER_FLAG_KEYS` for stored rows.
- **Settings**: `/settings/notifications` (ProfileMenu → Notifications). Unsupported builds show
  the App Store message instead of controls. While iOS has not been asked, the "Device
  notifications" card has an "Allow notifications" button that asks and registers the device
  without changing a switch (pokes default to on, so no switch led to the dialog). Taps route `data.url` (`highscore:///`, set by
  `apps/backend/src/jobs/playReminders.ts`) through `notificationPath`, cold start included.
- **Delivery needs a push key**: the operator runs `eas credentials --platform ios` → Push
  Notifications → set up a key once; until then Expo can't deliver to iOS.

## App Store release shape

`app.json` `version` is the App Store version **and** the runtime version (`appVersion` policy),
so it is `1.0.0` for the initial Store release — an OTA only reaches builds that claim the same
`version`. The build number is not in the repo: `eas.json` sets `appVersionSource: "remote"` with
`autoIncrement`, so EAS owns `CFBundleVersion` and increments it per production build.
Starting with 1.4.0, native builds support iPad and rotation. Include iPad screenshots
alongside iPhone screenshots for App Store submissions. Older binaries can receive the
responsive JS but need a new build for the device family and orientations.

Use `Screen` for bounded reading widths and `useScreenLayout` for paired sections.
Check live resize and iPad Split View. Games stays in one list with recent
days alongside it on wide screens. The catalog reads across each row before moving down.

## Photo uploads

Expo's web picker ignores `allowsEditing` and `quality`. Keep the canvas resize in
`src/lib/uploadImage.web.ts`. Native `uploadImage.ts` resizes with `expo-image-manipulator`. UIKit can return a rectangle even after confirming a square crop, so
check the rendered dimensions. Both platforms use `uploadPolicy.ts` for limits and retries.
Run `HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-profile`
from the repository root with the local API and HighScore running.

## Photo-library purpose string

`expo-image-picker` is an Expo auto-plugin, so leaving it out of `app.json` `plugins` still
ships a working picker — with the generic "Allow HighScore to access your photos" string, which
App Review can flag under 5.1.1(ii). The explicit `photosPermission` entry in `app.json` is the
one that describes the use (profile picture). Camera/microphone are `false` on purpose; the
picker never opens them. Any change here is a native change: bump `version`.

## Share while the app is open

`app/+native-intent.tsx` returns `null` for the share extension's sentinel deep link when the app
is already running (`initial: false`), so expo-router ignores it and `useShareIntentRedirect`
alone navigates. Returning `/` there raced the redirect and could land after it, dumping the user
on the Games home. Cold starts still park on `/`.

## Share while signed out

`useShareIntentRedirect` returns whether a payload is pending and `AuthGate`'s post-sign-in
resolver skips its `router.replace("/")` while it is — otherwise the async home redirect lands
after the `/share/pick-game` one and the shared score is silently discarded.

## Every way out of an account, and the auth screens

- **Leaving an account** (sign-out, account deletion, a refused refresh or an impersonation
  switch) runs `forgetAccountData` through the shared `AuthSession` in `useAuth.tsx`. This clears the
  query cache, device caches, the pending play, and every
  pending-link stash (`PENDING_LINK_STASH_KEYS`). Add new per-account device state there. A link
  screen that is **focused** when that happens stashes its token again (so sign-in comes back
  to it); one lower in the stack must not, or a plain sign-out brings an old link back.
- **A signed-in account never sees `/sign-in` or the display-name step.** AuthGate resolves the
  pending link once after sign-in; any later arrival there (a stale entry lower in the stack,
  reached with Back at the end of a link's new-account flow) goes home
  (`signedInAuthScreenAction`, `src/lib/authGate.ts`).
- **Optional-auth reads 401 an expired bearer**, so the normal refresh runs; a signed-in screen
  must never treat a response without `viewer` as signed out (`challengeLandingKind` →
  `no-viewer`: read again, then an error with Try again). Only the two home badges refetch on
  foreground (`useOnForeground`, from a real `background` state only: the simulator's `home`
  key does not produce one, switching to Safari does).
- **No push registration or send while impersonating** (`setPushRegistrationPaused` in
  `pushRegistration.ts`, kept in step by `useAuth`).

## Game detail for any game, challenges, and "Add more games"

`/games/:id` (`GameBoard.tsx`) renders any game, not only one in My Games: when My Games lacks it,
`src/games/screens/gameDetail/useGameDetailExtras.ts` reads `GET /v1/games/:id` (404 = "Game not
found") and the header shows only **Play** beside the title. **+ Add to My Games** sits below the board.
With a draft, the footer says **Add without posting**. **Post score and add game** hides the
footer while pending and confirms both actions on success. Use the detail game's ranking direction
even before membership arrives. Saved games keep **Post score**.
Outside My Games the day picker, poke, streak, the Manage library button and the ranking
"Change" footer are absent, and "Also play: Sam, Riley +3" names friends with the game who are not
on the board. `?challenge=<token>` (build it with `routes.game(id, date, token)`, i.e.
`gameRoute` in `src/games/lib/gameRoute.ts`) resolves `GET /v1/challenge-links/:token` (a 404,
another game's token or your own link is ignored) into a one-line banner until the viewer posts
that day and, for a non-friend, the challenger's score pinned on top with **Add {name}**
(`POST …/join`: `accepted` → normal board, `pending` → "Request sent"). The "Add more games" card under the
home list (`games/AddMoreGamesCard.tsx`, the list's footer on native and web) is a single centred button for 1–2 games and a
quiet row from 3 games on. The empty home uses a hero with icons and
one "Add some games" button, no title or line, and no invite link. Rows on a friend's profile
and in Add games open the detail (their Add button stays one tap). Rules: `src/games/lib/gameDetail.ts`
(tested).

**Trying a game.** Play on the page of a game outside My Games makes it today's trial
(`lib/trialGame.ts`, `state/trialGame.ts`): one game, in the device cache under one key that names the
account and the day, removed with the rest when an account leaves the device. While it is set, the home
shows "Trying today" above the cards, pinned outside the list's scroll (`games/TrialRow.tsx`): the name
and Post open the game's page, the X stops it. On the empty home it sits with the card in the middle,
because at the top a closed announcement would bring its X under the same finger. It ends when a screen
sees the game in My Games, or with the day, and hides while a post that adds the game is out. Coming
back from Play shows the usual paste sheet over the page itself (`useReturnToPaste` with a per-game
scope, since the home's sheet only knows My Games) with **Post score and add game**. Only the page in
front asks (`focused`), and a return on a later day asks nothing (`pendingPlayOnReturn`, which needs the
clock, not the screen's `today`). A result already in the page's box, or a score posted today, asks for nothing. On
the web Play stays a real link, so its `onPress` only records; it must never open or prevent anything.

## Add games (`/games/add`)

A full screen, not a sheet (`games/AddGame.tsx`; the route, file and `add-game-*` testIDs keep their
old names). Ways in: the home's last row and empty state, Post score's header and list, Manage
library, and the wide home's sidebar (`games/HomeSidebarLinks.tsx`). **Add games and Manage library
name each other at the top right** (`components/HeaderLink.tsx`) and take each other's place
(`router.replace`, also from Manage library's last rows), so Back from either goes to wherever the
player came from. Post score pushes, so its draft is there on Back.

**One box over one list.** Top to bottom: a search box (`SearchField`, shared with the challenge
menu), chips, then one `GameCatalogList` of ruled rows (no boxed cards). The screen reads both
`GET /v1/games/discovery?includeOwned=1` and `GET /v1/games/catalog` and merges them into one row per
game (`mergeCatalogRows`). A game a friend plays, listed or not, says who ("3 friends · Sam, Alex
+1"); one you played before says "Your 14 scores come back"; any other game says only how many people
play it (the catalog read carries no names, so a name on a row is always a friend's).
**It is one list, never sections with headers** (operator call): games you can still add first;
among them what more of your friends play, then what more people play (`sortCatalogRows`).

Under the name every row says what the game is, "Word games · nytimes.com" (`gameAboutLine`: the type
its chip uses and the site; never "Other", never a site that is already the name), then that line. The
page of a game outside My Games has the same line under its title.

**Chips** (`catalogChips`), in order, each only while it would change the list: All; "Friends play";
"Popular", which narrows nothing and orders by player count (`popularCatalogRows`), so it is absent
when the games you can still add are in that order already, as they are for a player with no friends'
games; "Played before N"; then each game type, ordered by the type's best-placed game. The search is one search over
everything (`searchCatalog`; name or site, `searchFold` in `lib/searchText.ts`) and keeps the list's
order. All rules are in `lib/catalogSections.ts`, `lib/playedBefore.ts` and `lib/linkQuery.ts`.

**Played before** is the catalog read's optional `playedBefore`: the caller's own games with scores
that are not in My Games, each with its score count, including games in no list. Absent (an older
server) or unreadable means unknown, never "none": no chip and no line in Manage library. Adding one
is a plain add (end of the list, new date added). Its row stays under the chip as "Added" for the
visit (`addedPast`), while the count drops. `routes.playedBefore` (`?chip=past`) opens the screen on
the chip.

One-tap Add stays on the screen and turns into a grey "✓ Added", the same as a game you already had
(operator call: one quiet state, no celebration); a game added on this visit keeps its place when the
refetch marks it owned (`keepInPlace`). One quiet way out, `ListdleLink` (operator call, Dec 2026),
links to the Listdle directory in two places, never both at once: after the last row, and under "No
games match “…”", which otherwise stays a bare line. It is not shown while loading, on a load error
or beside a link the search box is offering to add. Its URL is fixed: never add the search or anything
about the player to it. Players come back with a Listdle page's address instead of the game's own,
which would add a second game called "listdle.com", so the search box refuses any Listdle link and
says to use the game's own link or its name (`lib/listdle.ts`; it never fetches the page). The list
shows only what the two reads return (`docs/catalog-ops-runbook.md`); do not add a client-side "all
games" fallback.

## Adding by link: the Add games search box, and nowhere else

A link goes in the same box as a search ("Search or paste a game's link"). `linkQuery` says when the
text is a link (no spaces, a dotted site with a letters-only ending; `normalizeGameUrl` gives the key,
so `wordle.com` is already Wordle's). `searchCatalog` then shows the game at that address first, with
the other games on its site under it; when no game is there the link is a row of its own (`LinkRow` in
`GameCatalogList.tsx`: site, page path without query or fragment, and the same Add button). A link to a
page goes above the matches; a bare site that also finds games ("nytimes.com") is more likely a
search by site, so its link row goes below them. Add (or Return on the keyboard) posts the link
and the row becomes the game it made, in place (`withLinkGames`: a brand-new game is in neither
read), under whatever chip is on (`filterCatalogRows`' `keep`); nothing navigates. The header's "By link" button and its sheet were removed in Dec 2026
(operator call, with the library redesign), as were the older pinned footer (a second input that rode
the keyboard) and the "Can't find your game?" last row before them: don't add a second place for a
link. **The screen never reads or sniffs the clipboard.** The "You copied a link · Add it" suggestion
(#544) was removed in Dec 2026: any copied URL (a Slack message link) became a game with one tap.
Don't bring it back, nor a fake-input paste box or a "Type a URL instead" mode switch: a link is only
ever text the player typed or pasted into the box.

## Keyboard avoidance under the root SafeAreaView

`app/_layout.tsx` wraps the `Stack` in `SafeAreaView edges={["top", "left", "right"]}`, so every screen's frame
starts `insets.top` (~62pt) below the window top. keyboard-controller's `KeyboardAvoidingView`
measures its frame with `onLayout` (parent coordinates, not `measureInWindow`), so a screen-level
one pads **short by exactly `insets.top`** — the focused field ends up ~60pt under the keyboard
(the old Add-game URL footer did; iOS 26 applied 246pt against a 309pt keyboard). Pass
`keyboardVerticalOffset={insets.top}` (`useSafeAreaInsets`) as `AddGame.tsx` and
`onboarding/display-name` do. `GameBoard` and `PickGame` use `KeyboardAwareScrollView` instead: its
`bottomOffset` keeps Post or Save above the keyboard while a note is typed.

A focus glow on a **wrapper** around a `TextInput` needs `collapsable={false}` on that
wrapper (see the feedback composer). Adding a shadow only on focus can change the native
parent in Fabric. On iOS 26 that made the keyboard open and immediately close on a tap.

## Manage library (`/games/manage`) and the read-only home

The Games home does not reorder or remove (operator call, Dec 2026). Both live in Manage library
(`screens/ManageLibrary.tsx`, rules in the pure, tested `lib/manageLibrary.ts`, writes in
`hooks/useLibraryEdits.ts`). Two ways in open the whole list: the home's pinned Manage
library link beside the selected day (`games/LibraryBar.tsx`, outside the list's scroll) and
Add games' header, which switches in place. Two open it at one game
(`routes.manageLibrary(gameId)`, `?game=<id>`), with the row marked for a moment: a hold on a home
card and the board header's game icon. The board has no remove button.

On phones, home and the board share the calendar, date and chevron trigger in `DayPicker`.
A wide home shows the date above the list and keeps the picker and a Manage library link in the sidebar.

- **Drag** starts at once from a row's grip and after the shared hold anywhere else on the row.
  Native is `react-native-reorderable-list`; web is dnd-kit, where a mouse drags from anywhere and
  the grip skips the touch hold (`bypassActivationConstraint`).
- **Swipe (native only)**, `manage/SwipeRow.tsx`: left shows Remove and a swipe past
  `fullSwipeOffset` removes on release; right shows Top and Bottom. It is written on the gesture
  builder so it can run alongside the reorder list's pan (`simultaneousWithExternalGesture`): that
  pan claims every touch on the list and cancels a swipe otherwise. RNGH's `ReanimatedSwipeable`
  cannot be used here, because its relations only accept the hook API's gestures. Swipes are
  ignored while a row is dragged. Web has no swipe. The pan does not always cancel the row's own
  press, so a swipe's release can arrive as a tap: the row ignores a press while `swiped()` says
  the touch was a swipe. Check a left swipe on a simulator after changing the list's gestures.
- **A tap** opens the same actions as a sheet (Move to top, Move to bottom, Open board, Remove).
  Each runs from the sheet's `onClosed`. VoiceOver gets Move up, Move down and Remove as custom
  actions on the row.
- **Remove is immediate, with Undo.** The toast's Undo calls `POST /v1/games/:id/restore` with the
  removed row's `position` and `addedAt`, so the game returns to its place with its date added
  (an add would append it as new). A server without that call gets add, then move. Edits are
  optimistic on today's cached list with a rollback and share one mutation scope, so an Undo
  tapped while its removal is out runs after it. The list is read again once, after the last
  edit of a run (`settle`): a read between two queued edits shows the server's list without the
  later one, so the row jumps back. A new edit goes through `settle` and carries `EDIT_KEY`.
- **Search, chips and Sort are a view for the visit** (`LibraryViewState` → `libraryView`): screen
  state, never saved, and home keeps the player's order. `reorderable` is true only for the whole
  list in My order. Otherwise there is no grip, hold-to-drag, swipe right, Move row or VoiceOver
  move, because a position in a partial or sorted list says nothing about the real order. Remove
  and its Undo always act on the real order. `LibraryStatusLine` says why reordering is off.
- **Use as my order** saves the whole library in the sort shown, including games a search or chip
  hides, with `PUT /v1/games/order`; its Undo sends the earlier ids through the same call. The
  toast waits for the server. On failure (a 404 from a server without the call included) the
  order rolls back and the sorted view returns in the same step (`onFailed`, called from the
  mutation's own `onError`: a callback passed to `mutate` runs after `onSettled`). A failed Undo's
  toast stays with Try again, because the earlier order is nowhere else. There is no fallback to
  single moves, which could stop halfway.
- **A saved order renumbers every position**, so once one is saved in the visit (`orderSaved`) an
  Undo of a removal also moves the game between the neighbours it had on screen at the tap
  (`libraryPlace`). Never look them up when the request runs: the list may have been read again
  without the game. Its toast gives a number only while the whole list shows in My order.
- **The list may not match the library** when an order is saved (edited on another device):
  unknown ids are ignored and games left out keep their order after the listed ones. The client's
  `withOrder` and the backend's `setUserGameOrder` follow the same rule; change them together.
- **The line under a game is the number the sort goes by** (`libraryRowLine`), from
  `recentScoreCount` and `lastPlayedOn` on `GET /v1/games`. A server without them shows the date
  added and is not offered the two sorts that need them. `fetchMyGames` drops malformed values.
- Rows have a fixed height (`LIBRARY_ROW_HEIGHT`) so the list can open at any game.
- **Under the last game**: "N games you played before" (`games/PlayedBeforeRow.tsx`, absent at zero
  or when the server doesn't say), which opens Add games on that chip, then "Add more games". Both
  stay under a sorted list and are hidden while a search or chip narrows it (`view.narrowed`).

## Hold vs. tap on cards and rows

A hold on a Games-home card opens Manage library, and a hold on a library row starts a drag.
Once either _activates_ the tap is lost: RN `Pressable` suppresses `onPress` after `onLongPress`,
and dnd-kit stops the trailing `click` at document capture. The thresholds all come from
`REORDER_ACTIVATION` in `packages/ui/src/reorderActivation.ts` (500ms hold on native + web touch,
10px mouse travel on web). The previous 250ms hold / 4px distance swallowed hesitant taps and
trackpad-drift clicks: "tapping a game or a leaderboard row sometimes doesn't open the board
until the second tap". Don't hard-code a new `delayLongPress` or sensor constraint on these
surfaces; read it from the constant, and keep the native long-press and the web `TouchSensor`
delay equal.

## Open Graph cards (`functions/og/**`)

**No card is drawn in a Pages Function.** A function gets 10 ms of CPU (free plan) and drawing a
card takes hundreds. Until Dec 2026 every card was drawn there with workers-og; Cloudflare
killed the function at random, which reads as a "200 image/png" with an empty body (or
`error code: 1102` under load), and on `highscore.live` the edge kept the empty picture for a
day per location, so Messages showed no thumbnail. Now:

- **The site's own card is a file**, `public/og/default.png` ("HighScore / Compete in daily
  games"), served by Pages with no function. Redraw it with
  `pnpm --filter @workshop/backend run og:default-card` after changing the mark, the background
  or the layout; its words must match `HIGH_SCORE_OG_TITLE` / `HIGH_SCORE_OG_DESCRIPTION`.
- **The three per-link cards are drawn and stored by the backend** and the functions
  `og/g/[token].ts`, `og/friend/[token].ts` and `og/c/[token].ts` only pass the bytes on
  (`serveTokenCard` in `functions/_lib/og.ts`), with the backend's `Cache-Control`. It reads the
  whole body and refuses anything that is not a PNG, so an empty or cut-off answer is never the
  picture the edge keeps; an unknown link or a backend failure gets a static card (the default
  card, or `public/og-challenge.png` for a challenge link), held five minutes.
  - Play link ("Play games with Josh") and friend invite ("Josh wants to be friends"):
    `GET /v1/game-share/:token/card` and `GET /v1/friends/requests/:token/card`, drawn by
    `apps/backend/src/lib/textCard.ts` (the mark over one line of words, which wraps onto two
    when it is long; the text is measured with the real font, so even a 40-character name is
    drawn whole, and only a name too wide for two lines is cut, with an ellipsis that touches
    its last letter) and stored under a hash of the words. A name the card's one font cannot
    draw (anything but Latin, Cyrillic or Greek, or an emoji) gets the nameless line.
  - Challenge link: the challenger's photo beside the game's icon, **no words** (previews are
    shown small, where text in the image stops being readable; the link title says "{name}
    wants to play {game}", or "{name} scored {score} in {game}. Can you beat it?" with a current
    score). `GET /v1/challenge-links/:token/card`, `apps/backend/src/lib/challengeCard.ts`, root
    CLAUDE.md → "Challenge link". Its page names `/og/c/<token>.png?v=<cardVersion>` and only a
    finished card under its current version gets the day-long cache.

The cards carry a 1-day `s-maxage` + 30-day `stale-while-revalidate`, and the app **pre-warms**
the play and challenge cards the moment a link is minted (`prewarmGameShareCard` in
`src/games/lib/prewarmShareCard.ts`; the challenge mint's `cardImageUrl` is the page's URL). That
request is also what makes the backend draw the card, so the draw never sits inside the mint.
iMessage builds the preview on the sender's device, so the fetch lands the crawler on the same
colo's warm cache. If you add a new share surface, pre-warm its card the same way.

**The background is a pre-rendered raster**, `public/og-bg.png`, from
`pnpm --filter highscore-app run og:background` (`scripts/build-og-background.mjs`, zero deps):
resvg interpolates gradients in sRGB with no dither, which greys out and bands on a dark card.
Keep it an ordered dither, not random noise or grain (random dither ≈2x, grain ≈5x the PNG's
bytes for no visible gain). The backend reads it, the mark (`public/icon-source.png`) and
`public/fonts/Inter-700.ttf` from here (copied beside the Lambda by its `scripts/bundle.mjs`).

Never add drawing to a function, and never test cards by sending a burst of uncached requests at
production: 48 of them got every card on the site refused for minutes. To see the pass-through
locally: `npx wrangler pages dev public --binding EXPO_PUBLIC_API_URL=http://localhost:8787`
from `apps/highscore`, then `GET /og/g/<token>.png` (local wrangler enforces no CPU limit, so
anything that draws locally proves nothing about production).

## Game icons (`src/games/components/GameIcon.tsx`)

Every game icon in the app is `<GameIcon gameId style fallback />`, which loads the backend's
copy (`GET /v1/game-icons/:gameId`, root CLAUDE.md) and draws `fallback` when there is no game
or the picture fails. Never put `Game.iconUrl` in an `Image`: it is a third-party URL, often
blurry, sometimes an SVG (which React Native's `Image` does not draw on iOS) or dead. The route
always answers with a PNG or JPEG, so nothing here needs an SVG renderer; `react-native-svg` is
in the 1.3.0 binary (see "Preloaded natives") for the day something does. `iconUrl` is still on
the API shapes for old JS and for "does this game have an icon at all" (`catalogTeaser`).

## Pictures kept on the phone (`src/lib/storedImage`)

`StoredImage` downloads a picture once and then draws it from disk with no request
(`expo-image`; the browser's own cache on web). It never re-checks, so give it only an address
whose picture never changes. `Avatar` does this itself for `/v1/images/…` and `?v=` addresses and
uses React Native's `Image` for a player's bare address, so pass `avatarVersion` to
`userAvatarImageUrl` wherever the response has it. Game icons have no version: `storedGameIconUrl`
puts the download day in the address, and after a week shows the old icon while a new one downloads.

## Posting together

Offer “Played together?” on today's draft and on the poster's saved result in the board
or unchanged editor. The initial post is solo. Later invitations use the displayed
revision and never re-post the score. Keep the picker actions outside the scrolling list.
On a draft, each Add or Added tap is saved at once and survives every way of closing the
picker. Nothing is sent until **Post & invite**. A posted score keeps its explicit Invite
button, and closing its picker drops the selection.
Keep Accept and Decline directly on the invited player’s copy of the ranked row in Home and
on the board. A shared row has one owner (`entry.userId`), one note and one conversation.
Use `scoreByline` for the names, avatar and profile link on Home, the board and the thread.
When the viewer only knows a teammate, the server puts a friend first in `playedWith` and
sets `viaTeammate`. Keep the owner ID for the conversation, reports and score operations.
Use `hasScoreCredit` for highlighting and played state. Only the owner can edit or clear.
The detail board lets teammates leave and the owner remove them. Shared replies must show
their wider audience before sending. Cover both friend circles in `highscore-play-together.spec.ts`.

## Posting a score never waits on a round trip

The Post button is open the moment there is text. The server dry run (`useScoreCheck`) is
advice: "Checking…", a late preview and a wrong-game warning all leave Post enabled, and only
the server's own "nothing to post" refusal (a bare link or title) holds it — `blocksPosting` in
`src/games/lib/scoreCheck.ts` is the one place that decides. A post made while a wrong-game
warning is on screen is sent as `wrongGame.choice: "here"`; a wrong reading is one tap to fix
from the row. The share flow asks for one
preview (`POST /v1/games/score-preview`), which seeds the per-game check's cache inside its own
`queryFn`; `useScoreCheck` on that screen gets no game id until that answer is in, so the
registry's guess at the game can't send a second, identical `scores/preview`.

All score writes go through `useScoreWrite`, including Move, Undo, Fix score and note edits.
Close the composer or navigate on tap. The mutation outlives the screen and captures the player,
game, day, result, note and pick. `pendingScores.ts` projects pending writes over server data in
both home queries (today and the viewed day) and on the board. Never put guesses in the query
cache. The shared `rankEntries` handles ties and losses. A successful write installs the server
response before the overlay drops. A refusal drops only that write, even across a poll. Same-day
edits to one game run in order via a mutation scope. Retry skips completed setup, and Edit uses
the failed mutation ID so the pasted result stays out of the URL. Except for the combined post and add above, a new post plays the 1.6s
“Score added” check on tap. Edits use a plain pencil, notes and retries stay quiet, and ordinary
server success never replays the toast. Edit/Retry hold the failed mutation in memory while the
action is available. The toast provider owns the queue and motion clock across modal handoffs.
A post pins the server revision at the tap (`withScoreBasis` in `scoreWrites.ts`). Retry keeps it.
Only a confirmed earlier local write can supply a newer revision to a queued post. Missing history
means create only. On 409 `SCORE_CONFLICT` the board refetches and **Review** reopens the result
as a draft. Which draft the board opens with and what a tap submits are pure in
`src/games/lib/scoreDraft.ts`; `GameBoard` reads it once on mount and `components/ScoreComposer`
only renders. A late `PostedScoreCheck` can still offer Move or Undo, and reminders and teaching wait for
confirmation. See `scoreWrites.test.ts` for races and partial moves.

**Every post ends at that game's leaderboard.** `useScoreWrite` requests one landing per tap
(`state/scoreLanding.tsx`, rules in `lib/scoreLanding.ts`), so a new posting surface gets it for
free; the Games home or board in front uses it up, holding its place until the save's own refetch is
in or the player scrolls. Don't scroll from a screen's own post
handler, a query or an effect on entries: notes, polls and later refetches must leave the list alone. A
game new to the library waits for its real card, which joins at the end. `tests/smoke/score-landing.spec.ts`
covers each entry point on web; the native list is virtualized, so check changes to
`GameCardList.tsx` on a simulator with 30 or more games.

## Home leaderboard rows

`StandingsCard` picks one layout for all of a card's rows, from `src/games/lib/standingsRowLayout.ts`.
A recap whose every line fits between the avatar and the score box sits there, with no name. If any
row's does not fit, every row in the card shows the name there and its recap below at full width.
Never put a label or control on the recap's line: what it takes, a long share loses. A row shows its
number once, in the box, so "Score: N" stays off the home ("Didn't finish" and "adjusted" stay). The
home previews a share of more than eight lines; the board shows all of it.

## Pokes and challenges client

There is one nudge client (the v1 board, its `unreachable` toast and the header's Copy are
gone). A home card shows a 16px
poke hand just left of each friend's score box once the viewer posted that game today
(`homePokeHandsShown`; rows get 2px more padding so each 44pt target misses its neighbour; the
viewer's own row keeps an empty slot), and its Play turns into the poke button (24, grey like the
header icons), which opens the challenge menu; the board's hands are 16 and left of the score box
too, with the viewer's edit pencil shrunk to 16 in the same place. The detail header's buttons
come from `gameDetailHeaderButtons` (`src/games/lib/gameDetail.ts`): on today the poke button
whether or not the viewer posted (the menu works before posting; its "Send a link" row mints a link with
no score), no Copy, and a game outside My Games gets a labeled Play link alone. The menu
(`ChallengeMenuSheet`) is titled "Challenge a friend" with the game and what is left today on
one line under it (`challengeMenuSubtitle`). The whole card opts into `Sheet.swipeToDismiss`.
A pull that starts in a scrolled list belongs to that list until release, even if it reaches the top.
Keep the native scroll gesture off web because it overrides the list’s directional CSS touch action. The list has no headers (`challengeMenuRows`: friends with the game, then the
first 20 without it, then "Show N more"). Past 8 friends a quiet "Search friends" field sits above the list (`challengeMenuSearchRows`, never autofocused; the list keeps its height while typing and shrinks for the iOS keyboard). Each row's action is the hand drawn as a button (48x40,
hand at 24), which once sent is the same hand in yellow with no button around it (no word). The "Send a link" row is the only place the client mints a challenge link (`usePokeSender` no longer exposes
`shareLink`). Keep Play and Challenge labeled in fixed order. Highlight Play until the viewer posts today,
then Challenge. The date and streak sit beneath the game name on phones. If space is tight, put
them beside the actions below the title. Library removal belongs in Manage library. Rules, copy
and cache writes are pure in `src/games/lib/nudges.ts`; `src/games/hooks/usePokeSender.tsx` is the one sender (both
screens mount its `sheets`): it toasts when today's allowance is spent and otherwise sends.
**A send goes out on the first tap and never waits on this device's notifications**: never
asked, denied, no token, an expired one, or the web all send the same way (until Dec 2026 a
sender without push got a "Pokes go both ways" sheet, and the web a "Download HighScore"
toast; two players asked for it gone). The sender reads no permission, posts no token and opens
no sheet, and `canSend` on the server's allowance (always true now) is not read, so an old
cached `false` cannot hold a send; `nudgesSend.test.ts` scans the sender, the menu and the
nudge rules for both. A refusal still carrying the retired `sender_unreachable` reads
"Couldn't send that". Whether the recipient also gets a push is theirs alone (their device,
their "Pokes and challenges" switch); the invitation to turn notifications on is the inbox
card ("Play reminders" above), never the send path. **A send is optimistic, and the pattern is `src/games/lib/pendingNudges.ts`: the query cache
holds only what the server said.** A send is a react-query mutation (`nudgeMutationOptions`);
the mutations still pending are the optimistic state (`usePendingNudges`), and each screen reads
its query through an overlay in `select` (`withPendingNudgesOnGames` / `OnBoard` / `OnMenu`):
server data plus the sends still out. So the hand lights and the allowance drops on the tap,
a failed send is simply no longer pending (there is no undo code), a refetch that lands mid-send
cannot unlight a hand, and a send started on the home shows on the board. The mutation's
`onSuccess` writes the server's answer (its `kind`, its numbers) before the send stops being
pending. The haptic and the "You poked / challenged {name}" toast fire on the tap
(`guessNudgeKind`: menu = challenge, row hand = poke); a refusal toasts why. **Never
`setQueryData` a guess and never write an undo**; a new surface that shows hands or the
allowance gets an overlay and a line in `writeNudgeSent`. Copy this shape for other optimistic
writes. The hand never shows a spinner. The menu refetches on every open (the 30s default `staleTime` would show stale rows).
A spent day reads `OUT_OF_POKES_MESSAGE` everywhere (toast, the line under the menu's title, board footer), dims
the hands and menu icons (opacity 0.35, still tappable for the toast) and never stacks that toast
(`outOfPokesToastDue`). A lit hand's label is `pokeHandLabel`: "Challenged" when the friend is in
`challengedUserIds` (board and home, plus the send's `kind` written into the caches).

## Feedback (`src/feedback/`) — one sheet, opened from anywhere

`FeedbackProvider` (mounted in `app/_layout.tsx`, inside auth and toasts) owns the one Feedback
`Sheet` and the draft. A screen opens it with `useOpenFeedback()`, which reads the route itself
(`feedbackScreen(useSegments())`, so the Games home is `/` and a board is `/games/[id]`); pass
only what the screen alone knows (`{ gameId, periodKey }` on a board). Entry points:
`FeedbackButton` — the outlined pill floating bottom-left on Games home, `GameBoard` and
`FriendsHome` — and Profile → Help → Feedback (the sheet until the player has a thread, then
`/feedback`, whose “New” opens the sheet). Rules and copy are in the pure,
tested `src/lib/feedback.ts`. Things that are deliberate:

- **The keyboard is up when the sheet opens** (`autoFocus`; the input is rendered only while the
  sheet is, so it re-focuses on every open). Don't put anything before the text box that needs a
  tap first: no category, no rating.
- **The text box is uncontrolled** (`defaultValue`, no `value`): the platform owns the text and
  the provider only listens. **A successful send clears the draft outright and ignores text
  changes until the next open.** iOS commits a pending autocorrection when Send is tapped and
  again as the keyboard goes away; each arrives as an `onChangeText` and used to come back as a
  stray draft on the next open. So that clearing is safe, the box and Cancel are locked and the
  sheet cannot be dismissed while a send is out, and the request gives up after 15 seconds.
  (Testing note: `lim ios type` on a just-installed app races iOS autocorrect on the first
  keyboard use and "drops" words; it types exactly from the second open on. That is the tool,
  not the box.)
- **The draft lives in the provider, not the sheet**, so Cancel or a stray backdrop tap never
  loses typed text; it clears on a successful send and when the signed-in account changes. A
  failed send keeps the sheet open with the text in place.
- **The pill hides while the keyboard is open** (it would ride up over a paste box inside a
  `KeyboardAvoidingView`), sits opposite the home "+" and is centred on its disc
  (`HOME_ACTION_DISC_CENTER`). A screen that shows it pads its scroll content by
  `feedbackButtonInset(insets.bottom)` so the last row scrolls clear, and the pill registers a
  toast inset so toasts land above it.
- **Images:** "Add image" (up to `FEEDBACK_MAX_IMAGES`) opens the photo library through
  `src/lib/feedbackImagePicker.ts`. Each pick shows as a thumbnail at once and
  uploads on its own; Send waits for uploads, and a failed one is taken out with a short reason.
  **Do not call `requestMediaLibraryPermissionsAsync` there:** the system picker needs no
  permission, and asking would show the purpose string that describes profile pictures. See "Photo uploads" for resizing and compatibility.
- **Adding it to another screen** is `<FeedbackButton />` as the last child of `Screen` plus that
  scroll padding. It renders nothing when signed out. Don't open the sheet from inside another
  `Sheet` (two stacked `Modal`s; see the root CLAUDE.md Sheet note): close that one first and
  open from its `onClosed`.
- **Copy is a label, not a sentence.** Title "Feedback", the hint "Your bug report or feature idea" (the operator's wording), Send; no caption. Keep toasts and errors to a few words.
- **No line listing what is sent.** The context (screen, game and day, version, commit, EAS
  update, platform) is attached silently; the privacy page lists it. The operator asked for a bare box.
- **Which build is running:** `src/lib/buildInfo.ts` is the one source for the Profile footer
  (tap copies it) and for `commitSha` / `updateId` on each new report, shown in the admin thread's
  Details. `build-commit.js` takes the commit from the build platform (EAS Build, Cloudflare
  Pages, GitHub Actions). Keep it out of `eas.json` and app config `extra`: both feed the iOS
  fingerprint, so every merge would cut a native build. Local builds show no commit.

`src/admin/FeedbackBuildCard.tsx` sends selected reports directly to Niteshift.
**Operator only, by hand. Agents never start one.** Link task → Start new task defaults to
investigating and opening a verified fix PR if warranted. Merging requires a separate
operator instruction in the task after the PR opens. Keep the request key stable across
retries and block uncertain sends. See `docs/feedback-build-runbook.md`.

**Threads with the team** (root CLAUDE.md → "The admin answers players in the app"): the player
reads and answers at `/feedback` (`MyFeedbackScreen.tsx`, rules in the pure, tested
`threads.ts`), reached from Profile → Help → Feedback, an inbox row or the push. That row opens
the Feedback sheet while the player has no thread and the page otherwise (`feedbackRowAction`);
the page's “New” opens the sheet for a new thread. The sheet invalidates
`myFeedbackQueryKey` after a send so the row switches to the page. A thread link (`?thread=<id>`) opens that conversation.
At 840px and up the list stays alongside the thread. Keep the per-thread fetch even on
wide screens because the list is capped. Inbox search passes only the message ID as
`match`. The local search in Conversation only sees public posts. A new report sent from
/feedback opens its thread except during impersonation, when it belongs to the admin.
The admin taps the conversation preview in the Feedback tab. Both sides use
`src/feedback/Conversation.tsx`. Close and Reopen change status. Details holds the private note.
Today and the sidebar count use Player last. The Feedback section opens on Open.
`useAdminRoute` pushes dashboard destinations on web. On iOS, push full screens (sections,
threads and tools) so the native swipe reveals the same parent as the arrow. Keep Next,
filters, typing and split-pane selections in place. A Today preview goes straight to the
thread, so Back returns to Today. A direct phone link gets its missing parents from
`adminLinkParents` only when there is no previous Admin screen. Closing Admin pops
consecutive `admin/index` entries.
Keep drafts out of route params. The selected `feedbackId` can be outside the
filter after a reply or move, so keep displaying it even when its queue row disappears.
By task filters by exact ID. Search also matches private notes. A stale batch fails as a unit.
Message related players requires a message and each additional report is opt-in.
`useReplyDraft` keeps text and `useReplyImages` keeps the uploads in memory across navigation and
filter changes. Both use the same draft key. The sheet and replies share `FeedbackImages.tsx`
so a pending upload blocks both the send button and the desktop shortcut. An admin can
also be the sender, so the admin draft uses `admin:<id>` and the player draft uses `<id>`.
Web paste and drop in `ImageDropZone` must call the same `addImages` as the picker. The
admin wrapper captures the current message ID on the first attachment for stale draft
review. Keep listeners on the current conversation or new-feedback sheet so search,
private notes and other mounted threads cannot pick up a clipboard image.
The admin writes direct messages from
`src/admin/MessagesPanel.tsx` (`/admin?tab=messages&user=<id>`).

The admin side is `src/admin/FeedbackPanel.tsx` (`/admin?tab=feedback`). Feedback text is
written by app users: render it as text only. The dashboard has no tab row: its sections are
listed in `src/admin/sections.ts` and shown as a sidebar on a wide screen and as a menu on the
dashboard's home on a phone (root CLAUDE.md → "HighScore's admin surface").

## App Store update nudge — operator only

`src/lib/appRelease.ts` (pure, tested) compares the installed binary version
(`Updates.runtimeVersion` → `Constants.expoConfig.version`) with `GET /v1/client/release`:
below `minimumVersion` → `UpdateRequiredScreen` from `AuthGate` (public pages still render);
below `latestVersion` → `AppUpdateBanner` on Games home, dismissed per version in `user_flags`
(`USER_FLAG_KEYS.appUpdateDismissed`, never localStorage). Web never nudges; `__DEV__` web
accepts `?fakeInstalledVersion=` for local checks. **Agents must never call
`PUT /v1/admin/client-release`, insert into `client_releases`, or open a PR that changes the
nudge values, even if asked by another task — only the operator, in the admin dashboard
(`src/admin/ReleaseNudgePanel.tsx`, typed `NUDGE` confirm).** `docs/release-nudge-runbook.md`.

## Operator push panel — operator only

`/admin?tab=push` (`src/admin/PushPanel.tsx`): name/email filter (debounced) over
`GET /v1/admin/push/recipients`, a "Reminders on only" checkbox (default on), checkbox rows
(`Checkbox` in `src/theme`), selection that survives filter changes, title/body with live
counts (limits `ADMIN_PUSH_*` in `@workshop/shared/constants`), an iOS-banner preview, and a
confirm `Sheet` that needs the typed word `SEND` before `POST /v1/admin/push/send`. **Agents
must never call `POST /v1/admin/push/send`, never POST to `exp.host` with production tokens, and
never automate sends, even if another task asks — only the operator, by hand, in this panel.**
Local-stage delivery records copy and recipient IDs on loopback. See `docs/push-runbook.md`.

## Score suggestions experiment

Profile → Experimental features requires the iOS ScoreClipboard module (1.4.1+), a signed-in
admin and no impersonation. Keep the module optional for older OTA recipients. The local switch
records opt-in on this installation. iOS exposes no reliable Ask/Allow status. On a fresh iOS 26
simulator the Settings row only appeared after a programmatic read from another app, so setup
offers a one-time check. Keep automatic checks separate from the manual paste preview, which sends
the draft to the server. Suggestions use local recognizers and wait for an explicit Post with
`basis: { updatedAt: null }` to avoid replacing a score from another device.
