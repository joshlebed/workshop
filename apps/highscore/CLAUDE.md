# apps/highscore — coding agent guide

HighScore owns its complete frontend under `app/` and `src/games/`. Style, layout, branding, and
client behavior should be implemented locally so they cannot change Workshop users. Do not move
presentation code back into a shared package.

Shared boundaries are contracts and primitives only: `@workshop/api-client`, `@workshop/shared`
(`games`, `gameRegistry`, `gameRecognition`, `gameCodeSandbox`, `scoreParsing`, `summarySpec`), and
`@workshop/ui`.
Workshop has had no Games UI since 2026-11-06 (it only forwards old `/g/:token` links here).

## Theme (`src/theme/`) — the only source of visual tokens

HighScore is dark-only and app-themed per `DESIGN.md`. Every visual import — `tokens`, `Text`,
`Button`, `Card`, `Chip`, `Sheet`, `Avatar`, `IconButton`, `Screen`/`HomeHeader`, `EmptyState`,
`PullToRefresh`, `useToast`, `BarChart`, `PixelIcon` — comes from `src/theme`, never from
`@workshop/ui` (only its behaviour helpers may be imported: `haptics`, `confirm`,
`openExternalUrl`, `formatRelative`, `goBack`, the reorder constants, `GoogleSignInButton`, and
the `/clipboard` `/navigation` `/reorder` `/share` subpaths). `grep -rn "@workshop/ui" apps/highscore`
should list only those. Gotchas:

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

## Share flow

Shared links have two opening mechanisms: iOS Universal Links (the existing
`applinks:highscore.live` entitlement + deployed AASA) and server-rendered App Links
metadata in the Pages HTML for `/g/:token` and `/friends/accept/:token`. Meta browsers
may keep either link on the web; `OpenInAppCard/impl.web.tsx` then attempts the iOS
scheme once and keeps a real anchor for browsers requiring a tap. Never promise a
forced handoff: Messenger controls it. Keep the exact token in each native target,
cancel manual-open fallback timers when the page loses focus/visibility, and retain
the per-tab web choice across sign-in (`useInAppBrowserPrompt`) to avoid reopening
the app after “Continue here”. Desktop browser checks cannot prove the final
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

HighScore has no Workshop-style `/share` chooser — there is nothing to choose between, so
`_layout.tsx` sends the iOS share intent straight to `/share/pick-game` and `app/share/index.tsx`
renders the same `PickGame` screen. Every share affordance Workshop puts on its chooser has to live
on `PickGame` instead; the detected-score card with the one-tap **Post** button is the one that
matters. `PickGame` re-runs `detectSharedScore` over the live paste-box draft rather than the frozen
route params, so a share the iOS sheet stripped to a bare referral URL (`isResultlessShare`) shows a
"paste your result" prompt that turns into a Post button as soon as the result is typed in.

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
read → the card is up at once and the score comes from that game's `scores/preview`. The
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
the walkthrough opens when that flow hands off to home with a game added; an empty home runs its
own friends → games onboarding and shows neither the walkthrough nor the card) and stamps
`onboardedAt` on the
`games.share-sheet-announcement` flag so it happens once per account. Skipping it (X) leaves the
announcement card on the home as the reminder; only the card's X (`dismissedAt`) or finishing the
walkthrough (`completedAt`) retires the card. Rules in `src/lib/shareOnboarding.ts` (hidden while
flags load, hidden once already-adopted via `games.share-extension-score`); the walkthrough is
`src/screens/ShareSetupWalkthrough.tsx` and the persistent entry is the "Share sheet" row in
You → Account. **Both entry points are runtime-gated to iOS
1.2.0+** (`runtimeHasShareSetup`, `SHARE_SETUP_SUPPORTED`): the code is JS-only and reaches every
supported runtime, but the rollout plan is 1.2.0 users first while 1.0.1/1.1.0 get the App Store
nudge. Lower `SHARE_SETUP_MIN_RUNTIME` to widen it; the route itself renders on any binary.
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
devices don't re-blast. **Merging the announcement PR is the blast** — OTA ships ~60s after merge.

## Public pages (`/support`, `/privacy`, `/terms`)

All three routes render with no session. `src/lib/publicRoutes.ts` is the single source of truth, and
`AuthGate` in `app/_layout.tsx` consults `isPublicRoute` before every redirect **and** before the
loading / "can't connect" interstitials — a public page has to resolve even when the API is
unreachable. The first two URL literals are registered in App Store Connect (support URL + privacy policy
URL) and `/terms` is the EULA the sign-in screen links to (Guideline 1.2), so renaming any is
a metadata change, not a refactor. Copy lives in `src/lib/legal.ts` and
is pinned by `legal.test.ts`: every claim there about what HighScore stores, how long it keeps it,
and what it never does must stay literally true of the shipped app. The screens are thin wrappers
over `src/screens/legal/LegalScreen.tsx`. The AASA (`functions/.well-known/`) only claims `/g/*` and
`/friends/accept/*`, so iOS leaves these in the browser where a reviewer expects them.

## App Review 1.0 (9) rejection fixes — don't regress

- **Guideline 4 (Sign in with Apple artwork):** the Apple button is the system
  `AppleAuthenticationButton` in `src/components/AppleSignInButton/impl.tsx` (web variant beside
  it). Never swap it back to the styled `Button` — Apple checks the logo is theirs.
- **Guideline 5.1.2 (consent before uploading scores):** the sign-in legal line and the paste
  sheet caption both say scores are uploaded and shown to friends; the privacy page says the same
  and that there is no global leaderboard. `legal.test.ts` pins those sentences.
- **Guideline 1.2 (UGC):** `/terms` EULA, Report (profile page + long-press a friend's score on
  the per-game board → `ReportSheet`), Block (profile page; unblock in Edit profile → Blocked
  users). Emoji reactions were removed from the HighScore client; the backend reaction
  endpoints stay for old binaries. Backend + operator side:
  `docs/moderation-runbook.md`.

## Account deletion

The App Store Review Guideline 5.1.1(v) control lives in the **Danger zone** at the bottom of
`src/screens/EditProfile.tsx` (profile menu → Edit profile). Rules live in
`src/lib/accountDeletion.ts`, not the component, so they're testable without a renderer: the
two-tap `nextDeletionStep` machine, the impersonation/signed-out guard, the consequences copy,
and `runAccountDeletion` — which clears stored credentials **only** after the server confirms.
A failed request must leave the session untouched and say the account still exists; never show
success for a request that didn't happen. The copy names the shared Workshop.dev account out
loud because deleting here really does delete there (one `users` row, see
`apps/backend/src/lib/accountDeletion.ts`). `src/lib/legal.ts` describes this flow and is pinned
by `legal.test.ts` — if the behavior changes, that copy changes in the same PR.

## Supported OTA runtimes

`supported-runtimes.json` next to `app.json` is the set of binary versions the OTA workflow
publishes to (see root CLAUDE.md → "Runtime-version policy"). Adding a native dependency means:
bump `version`, add it to the list, keep the older entries until a PR actually imports the new
module, then drop them in that PR. Never remove the current `version` from the list.

**Shipping a JS fix to pre-1.3.0 binaries** (1.0.1 / 1.1.0 / 1.2.0, SDK 55): `main` is SDK 58 and
publishes only to 1.3.0, so those runtimes are served from the maintenance branch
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
  how the MMKV attempt crashed on launch). Only a check made _before_ the `require` — the
  binary-version gate in `pushNotifications.ts` — keeps a missing or broken native module from
  loading. Prove a first use on a simulator build (`ns mobile build highscore`), not on web.
- **A feature PR that first imports one of these must drop every older runtime from
  `supported-runtimes.json` in the same PR** — an OTA that imports a native module crashes a
  pre-1.2.0 binary (`Cannot find native module …`). The one alternative is a **runtime gate**
  like `src/lib/pushNotifications.ts` (below): compare the binary version first, and only then
  `require` lazily inside a function (the version check is the protection; see the `try/catch`
  rule above). Then the older runtimes stay.
- **1.4.0 added `@bacons/apple-targets`** (the widget extension + its `ExtensionStorage`
  module); 1.3.0 stays in `supported-runtimes.json` because the only import is runtime-gated
  (see "Home-screen widget").
- **Any further native dep, config-plugin option, entitlement, or Info.plist key is another
  `version` bump + TestFlight build + App Review.** Silent/background push
  (`enableBackgroundRemoteNotifications` → `remote-notification` mode), notification sounds, and
  a custom notification icon are all plugin options and are deliberately left off.

## Home-screen widget (1.4.0+) — `src/lib/homeWidget.ts` is the only door

iOS WidgetKit extension "Who's played today" (small + medium), spike 9 of
`docs/onboarding-spikes-2026-11.md` (on `joshlebed/onboarding-spikes-plan`). Built with
**`@bacons/apple-targets`**, not `expo-widgets`: `expo-widgets` (alpha in SDK 58) hard-codes
`policy: .atEnd`, so the 30-minute refresh is impossible; its plugin always sets
`NSSupportsLiveActivities` in Info.plist (a capability we don't use, i.e. an App Review question);
and it runs a JS runtime inside the extension. apple-targets generates a plain SwiftUI target
from `targets/widget/` (`expo-target.config.js` + `HighScoreWidget.swift`; the `Info.plist` and
`Assets.xcassets` beside them are written by prebuild and committed), mirrors the
`group.live.highscore.app` App Group onto it, and adds the
`extra.eas.build.experimental.ios.appExtensions` entry EAS signs from (`npx expo config --type
public` shows it). It pulls SDK 55 copies of `@expo/config-plugins` / `@expo/prebuild-config` as
its own nested deps; the hoisted SDK 58 copies are unchanged.

- **Data path**: app → App Group → widget. `useHomeWidget` (root `AuthGate`) watches the query
  cache for today's `GET /v1/games` list (every fetch, refetch, and the `writePostedScore` write
  after a post), builds a `WidgetSnapshot` (`src/lib/widgetSnapshot.ts`: up to 4 games, your
  posted/not, friends who posted, `friendCount` from the server), writes it to
  `widget-snapshot.json` in the App Group container (`expo-file-system`
  `Paths.appleSharedContainers`; it ships in every binary as an `expo` dependency) plus a
  UserDefaults copy (`widget.snapshot`, via `ExtensionStorage`), and reloads the timeline twice
  (now and 1.5s later). **Keep the file as the primary channel**: on the simulator the widget's
  process kept reading the previous UserDefaults value after the app's write + reload (even with
  `CFPreferencesAppSynchronize`); the file has no per-process cache. Sign-out writes a
  signed-out snapshot. Never while impersonating.
- **Refresh policy**: the widget never touches the network. Its timeline is the snapshot now
  plus a rolled-over copy (every dot empty) at the next local midnight, with
  `.after(now + 30 min)`. No background fetch / `UIBackgroundModes` (App Review); a widget only
  learns what the app last saw.
- **Deep links**: `highscore:///games/<id>?src=widget&family=small|medium` opens the board, whose
  paste slot leads until you've posted (that's "tap to paste"). Medium rows are per-game
  `Link`s; the small widget is one `widgetURL` to the first game you haven't posted, else home.
- **What it never shows**: friends' names, pictures or scores — only counts. The privacy page's
  promise (scores are shown to friends, in HighScore) stays literally true;
  `widgetSnapshot.test.ts` pins that the snapshot carries no names or scores.
- **Runtime gate**: the facade `require`s `@bacons/apple-targets` lazily, only when
  `runtimeHasWidget` (iOS, binary ≥ `WIDGET_MIN_RUNTIME` 1.4.0) says yes; that version check, made
  before the `require`, is the protection (see the `try/catch` rule above); the 1.3.0
  runtime still gets every OTA. `homeWidget.test.ts` source-scans like the push test. Lower
  nothing here — 1.3.0 has no extension.
- **In-app entry**: `WidgetCard` on Games home after the first score (today, or a live streak),
  iOS 1.4.0+, once per account (`games.widget-card` `{ shownAt, dismissedAt }`), only when the
  share-sheet card isn't up, and gone once `games.widget-installed` exists. You → Account →
  "Home Screen widget" opens `/widget-setup`. Both show `WidgetHowTo`'s three system steps.
  `WIDGET_ENTRY_ENABLED` is the kill switch.
- **Instrumentation** (the spike's question: do widget installers score more on days 2–7?):
  `games.widget-installed` `{ firstSeenAt, via: "timeline" | "tap", family }` is the durable
  cohort marker — the widget writes `widget-marker.json` (and `widget.timelineAt` /
  `widget.families` in UserDefaults) into the App Group whenever it builds a timeline (placed
  widgets only, never gallery previews) and the app turns
  that, or a `?src=widget` tap, into the flag. Log-only `POST /v1/telemetry/widget` (CloudWatch
  filter `client_widget`): `card_shown`, `card_dismissed`, `howto_opened`, `snapshot_write`
  (throttled to one line per 30 min with a `writes` count), `widget_tap` (family, gameId),
  `widget_seen`.
- **Simulator**: `ns mobile build highscore` builds the extension with the unchanged manifest
  command. To place it: `lim ios perform --action type=touchDown,x=200,y=500 --action
type=wait,durationMs=1500 --action type=touchUp,x=200,y=500` on the Home Screen → tap Edit
  (top left) → Add Widget → type "HighScore" in the search → pick the result → swipe for medium
  → Add Widget → Done. `simctl` has no widget command. The App Group plist can be pulled with
  `lim ios pull-file Library/Preferences/group.live.highscore.app.plist ./g.plist --bundle-id
live.highscore.app --container-type group.live.highscore.app`, but cfprefsd flushes it
  lazily, so a fresh write may not be on disk yet.

## Play reminders (push) — `src/lib/pushNotifications.ts` is the only door

**`src/lib/pushNotifications.ts` is the only module that may load `expo-notifications`**, and it
does so with one lazy `require` inside `loadExpoNotifications()`, only after
`runtimeHasPush(Platform.OS, Updates.runtimeVersion ?? expoConfig.version)` says ≥ `1.2.0`, inside
a try/catch (a throw = unsupported). Never add a top-level `import`/`import()` of it anywhere —
Store users on 1.0.1 / 1.1.0 get every OTA and would crash. `import type` is fine.
`pushNotifications.test.ts` pins this (spy loader never called below 1.2.0; a source scan fails if
any other file under `src/` or `app/` mentions the package). Web is always unsupported;
`__DEV__` web accepts `?fakePushSupported=1` (fake: permission undetermined → granted, no token).

- **Registration** (`src/lib/pushRegistration.ts`): `_layout.tsx` re-posts an already-granted
  token once per launch (`POST /v1/me/push-token`, device IANA zone — the reminder hour is
  interpreted in the latest token's zone server-side); never while impersonating. `signOut`
  DELETEs it best-effort (3s cap) before clearing credentials.
- **Prompt moment**: never on launch. `usePostedScoreNotice` (every post surface) calls
  `usePlayReminderOffer()`; `PlayReminderPrompt` shows once per session if supported, OS
  permission is `undetermined`, and `user_flags` `games.play-reminder-prompted` is unset. Any
  answer (incl. backdrop dismiss) writes the flag; we never re-ask automatically. "Turn on" →
  OS dialog (after the Sheet's `onClosed`) → token → `PUT` prefs at the stored hour else the
  server's `suggestedHour`. The sheet opens 1.2s after the post so it never stacks on the
  closing paste sheet.
- **Funnel telemetry**: every ask reports to `POST /v1/telemetry/push-prompt`
  (`reportPushPrompt`, `src/api/telemetry.ts`) for the admin push funnel — the pre-prompt
  reports `shown` / `accepted` / `declined` (trigger `post_score`); `enablePlayReminder` /
  `ensurePushRegistered` take the trigger (`post_score` | `settings` | `poke`) and report
  `accepted` (no-pre-prompt triggers) plus `os_granted` / `os_denied`, only when the OS had not
  been asked yet. A new place that asks for push passes its own trigger (add it to
  `PUSH_PROMPT_TRIGGERS`).
- **Settings**: `/settings/notifications` (ProfileMenu → Notifications). Unsupported builds show
  the App Store message instead of controls. Taps route `data.url` (`highscore:///`, set by
  `apps/backend/src/jobs/playReminders.ts`) through `notificationPath`, cold start included.
- **Delivery needs a push key**: the operator runs `eas credentials --platform ios` → Push
  Notifications → set up a key once; until then Expo can't deliver to iOS.

## App Store release shape (1.0)

`app.json` `version` is the App Store version **and** the runtime version (`appVersion` policy),
so it is `1.0.0` for the initial Store release — an OTA only reaches builds that claim the same
`version`. The build number is not in the repo: `eas.json` sets `appVersionSource: "remote"` with
`autoIncrement`, so EAS owns `CFBundleVersion` and increments it per production build.
`ios.supportsTablet` is **`false`** on purpose — HighScore's layouts are phone-only and an iPad
device family would make App Store Connect require a second screenshot set. Flipping it back is a
native change: bump `version` in the same PR, and expect a fresh TestFlight build plus iPad
screenshots before the next submission.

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

## Add a game (`/games/add`)

A full screen, not a sheet: the home action bar's "Add game" and the empty state both push it.
A "Friends only" checkbox (`FriendsOnlyToggle`, default on; off = the official catalog) over one `GameCatalogList`; sections come from
`lib/catalogSections.ts` (`groupCatalogRows` — rows by weight, types by their top row), rows
from `friendsFeedRows` / `catalogRows`. One-tap Add stays on the screen and flips the row; the
footer URL add returns home. With "Friends only" off the list shows only what the backend lists
(`docs/catalog-ops-runbook.md`); do not add a client-side "all games" fallback.

## Keyboard avoidance under the root SafeAreaView

`app/_layout.tsx` wraps the `Stack` in `SafeAreaView edges={["top"]}`, so every screen's frame
starts `insets.top` (~62pt) below the window top. keyboard-controller's `KeyboardAvoidingView`
measures its frame with `onLayout` (parent coordinates, not `measureInWindow`), so a screen-level
one pads **short by exactly `insets.top`** — the focused field ends up ~60pt under the keyboard
(the Add-game URL box did; iOS 26 applied 246pt against a 309pt keyboard). Pass
`keyboardVerticalOffset={insets.top}` (`useSafeAreaInsets`) as `AddGame.tsx` does. `GameBoard`
and `onboarding/display-name` use the same wrapper without the offset and are likely short too;
fix them the same way when touched.

## Add-game "add by link" footer

`src/games/screens/games/addByUrl/AddByUrlFooter.tsx` is a plain input + Add with a one-tap
"You copied a link · Add it" suggestion above it (#544 compared five treatments; this won).
Two rules it relies on: `clipboardHasLink` only sniffs pasteboard _types_ (`expo-clipboard`
`hasUrlAsync`, which iOS allows without the paste prompt) so the suggestion can appear on
mount and on foreground without a tap, and every content read (`readClipboardLink`) happens
behind the user's tap — that tap is what triggers the prompt. `isLikelyGameUrl` is the
client-side twin of the server's `normalizeGameUrl` gate, so a pasted score never gets POSTed
as a URL; non-link text lands in the box with a hint. Web never sees the suggestion (browsers
can't sniff types) and gets the bare input. Don't bring back a fake-input paste box or a
"Type a URL instead" mode switch.

## Reorder activation vs. taps (Games home)

Every Games-home card is both a drag handle and a stack of tap targets, and once a drag
_activates_ the tap is lost: RN `Pressable` suppresses `onPress` after `onLongPress`, and dnd-kit
stops the trailing `click` at document capture. The thresholds all come from `REORDER_ACTIVATION`
in `packages/ui/src/reorderActivation.ts` (500ms hold on native + web touch, 10px mouse travel on
web). The previous 250ms hold / 4px distance swallowed hesitant taps and trackpad-drift clicks —
"tapping a game or a leaderboard row sometimes doesn't open the board until the second tap". Don't
hard-code a new `delayLongPress` or sensor constraint on these surfaces; read it from the constant,
and keep the native long-press and the web `TouchSensor` delay equal.

## Open Graph cards (`functions/og/**`)

Three cards — default, `/og/g/:token` (play link), `/og/friend/:token` — share one renderer in
`functions/_lib/og.ts`. Two things are deliberately **not** done at request time:

- **The background is a pre-rendered raster**, `public/og-bg.png`, from
  `pnpm --filter highscore-app run og:background` (`scripts/build-og-background.mjs`, zero deps).
  Satori/resvg interpolate CSS gradients in sRGB with no dither, which greys out and bands on a
  dark card. The script blends icon-palette colour fields in OKLab and applies a 1-LSB Bayer
  dither. Keep it ordered dither, not random noise or grain: the card PNG is re-encoded by resvg
  on every render, and its byte size is most of a cold card's end-to-end time (random dither ≈2x,
  grain ≈5x the bytes for no visible gain at OG sizes).
- **Fonts are self-hosted** (`public/fonts/Inter-{500,700}.ttf`, OFL) and loaded through the
  ASSETS binding by `functions/_lib/fonts.ts`, memoised per isolate. Don't reintroduce
  `loadGoogleFont`: it keys its cache on the glyph subset (so on the sharer's name), re-fetches
  the TTF every request, and leaves the colo.

The remaining cold cost (~0.6s) is resvg PNG-encoding a full-entropy 1200x630 image and is not
tunable from workers-og. So the cards carry a 1-day `s-maxage` + 30-day `stale-while-revalidate`
(`OG_CARD_CACHE_CONTROL`), and the app **pre-warms** the play card the moment a link is minted
(`prewarmGameShareCard` in `src/games/lib/prewarmShareCard.ts`). iMessage builds the preview on the sender's
device, so that fetch lands the crawler on the same colo's warm cache. If you add a new share
surface, pre-warm its card the same way.

## Posting a score never waits on a round trip

The Post button is open the moment there is text. The server dry run (`useScoreCheck`) is
advice: "Checking…", a late preview and a wrong-game warning all leave Post enabled, and only
the server's own "nothing to post" refusal (a bare link or title) holds it — `blocksPosting` in
`src/games/lib/scoreCheck.ts` is the one place that decides. A post made while a wrong-game
warning is on screen is sent as `wrongGame.choice: "here"`; a wrong reading is one tap to fix
from the row. On success every surface (home paste sheet, board, share flow) writes the returned
score into the cached `GET /v1/games` list through `writePostedScore` (`src/games/lib/postedScore.ts`),
toasts and navigates at once, and lets the list refetch re-rank in the background — never
`await invalidateQueries(...)` before the toast or the navigation. The share flow asks for one
preview (`POST /v1/games/score-preview`), which seeds the per-game check's cache inside its own
`queryFn`; `useScoreCheck` on that screen gets no game id until that answer is in, so the
registry's guess at the game can't send a second, identical `scores/preview`.

Because Post never waits, a post can land before its preview said anything. The server then
returns `check` on the post (`PostedScoreCheck`: the wrong-game match, the same-text day), and
`usePostedScoreNotice` (`src/games/hooks/`) turns it into the one toast every post surface shows:
plain "Score posted", or the advice with its action — **Move** (upsert to the named game with
`wrongGame.choice: "there"`, then clear here) or **Undo** (clear). Copy lives in the pure
`src/games/lib/postedCheck.ts`. A post that carried `previewSeen: true` has no `check`; the
response's `standings` block, when present, replaces the card's block in the cache outright.

## Feedback (`src/feedback/`) — one sheet, opened from anywhere

`FeedbackProvider` (mounted in `app/_layout.tsx`, inside auth and toasts) owns the one Feedback
`Sheet` and the draft. A screen opens it with `useOpenFeedback()`, which reads the route itself
(`feedbackScreen(useSegments())`, so the Games home is `/` and a board is `/games/[id]`); pass
only what the screen alone knows (`{ gameId, periodKey }` on a board). Entry points:
`FeedbackButton` — the outlined pill floating bottom-left on Games home, `GameBoard` and
`FriendsHome` — and the "Send feedback" row on the You page. Rules and copy are in the pure,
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
  `src/lib/feedbackImagePicker.ts` / `.web.ts`. Each pick shows as a thumbnail at once and
  uploads on its own; Send waits for uploads, and a failed one is taken out with a short reason.
  **Do not call `requestMediaLibraryPermissionsAsync` there:** the system picker needs no
  permission, and asking would show the purpose string that describes profile pictures. Native
  cannot resize (no `expo-image-manipulator` in the binary), so it re-encodes at JPEG quality 0.4
  and refuses what is still over 3 MB; web resizes on a canvas.
- **Adding it to another screen** is `<FeedbackButton />` as the last child of `Screen` plus that
  scroll padding. It renders nothing when signed out. Don't open the sheet from inside another
  `Sheet` (two stacked `Modal`s; see the root CLAUDE.md Sheet note): close that one first and
  open from its `onClosed`.
- **Copy is a label, not a sentence.** Title "Feedback", the hint "Your bug report or feature idea" (the operator's wording), Send; no caption. Keep toasts and errors to a few words.
- **No line listing what is sent.** The context (screen, game and day, version, platform) is
  attached silently; the privacy page lists it. The operator asked for a bare box.

`src/admin/FeedbackBuildCard.tsx` is "send to build": ticked rows plus the operator's
instruction become a Niteshift task. **Operator only, by hand; agents never start one.** Send
is locked until the server's preview on screen matches the current selection and instruction
(`buildRequestKey`) and `BUILD` is typed; keep that lock if you change the card. Security model:
`docs/feedback-build-runbook.md`.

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
