# apps/workshop: agent guide

One component tree builds iOS and web. Web is the quickest surface to work on. Setup and deploy
steps are in [README.md](README.md). This guide holds only what the code does not show.

## Design context

Workshop's briefs are the root [PRODUCT.md](../../PRODUCT.md) and [DESIGN.md](../../DESIGN.md).
Before impeccable or other design work, run `node scripts/design-context.mjs workshop` from the
repo root. It stops the skill from loading HighScore's briefs.

## Games and friends live in HighScore

Workshop has no games or friends screens. Two link screens must stay: `app/g/[token].tsx` and
`app/friends/accept/[token].tsx`. Old links in message threads still point at this domain and an
installed Workshop app opens them itself, so they forward to HighScore and must never 404. They
mount signed out. `openHighScore` has no `canOpenURL` check on purpose: that needs an
`LSApplicationQueriesSchemes` entry and a new binary.

- Keep the server's 410 answers (`middleware/workshop-games-sunset.ts`) for old binaries.
- The friends routes and `@workshop/api-client/friends` belong to HighScore. Do not delete them in
  a Workshop cleanup.
- `EXPO_PUBLIC_ENABLE_GAMES` in `eas.json` and the workflows does nothing. `eas.json` feeds the iOS
  fingerprint, so drop it only with the next native bump.

## Sign-in and account changes

- `AccountQueries` in the root layout scopes the query cache and toasts to the signed-in account,
  including impersonation. Keep share-intent handling outside that keyed provider, or a pending
  share is lost at sign-in. `tests/e2e/account-switch.spec.ts` covers the transition.
- **A nameless account stops at `/onboarding/display-name`.** Run the post-sign-in redirect only at
  status `signed-in`. Running it earlier consumed the return-path stash and looped the user between
  home and onboarding.
- After sign-in the first match wins: legacy invite, return path, pending share, home. The return
  path is single-use and accepts only `/l/`, `/list/` and `/invite/`.
- Both apps use `@workshop/api-client/authSession` for bootstrap and credentials. A request belongs
  to one `RequestSession`, and only that session may refresh and retry it, once. Pass the original
  session back when applying a profile or changing accounts.
- **Only a 401 from refresh clears credentials.** Network errors, 5xx, 429 and a missing endpoint
  keep them and show the retry state. Native keeps tokens in SecureStore. Web never stores a managed
  token: the refresh token is an HttpOnly cookie. Keep the legacy token upgrade.
- On iOS the Google hook throws on mount without `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, so render the
  button only when the id is set. The simulator target passes the public id, so keep that line in
  `.niteshift/mobile.yaml`.
- Google on iOS returns the `id_token` through the hook's `response` after `promptAsync()` resolves,
  never in its return value. Reading it directly silently returns the user to sign-in.
- Keep Apple's system sign-in button on iOS.

Account deletion removes HighScore data too, and the screen says so. Clear credentials only after
the server confirms. It is blocked while impersonating. `src/lib/legal.ts` must stay literally true
of the app (`legal.test.ts`), and `/privacy` and `/terms` open in every auth state.

## Navigation

- The root is a one-tab shell with its bar hidden. Keep the `(tabs)/(lists)` groups: URLs, deep
  links and `withAnchor` depend on them. Groups are absent from URLs but present in
  `useSegments()`. Tab content goes in the `(lists)` stack; auth, invite, share and hand-off routes
  go in the root stack.
- Use the static `tokens` for navigator backgrounds. `useTheme()` there flashes a light scene.
- **Pass `{ withAnchor: true }` to any `router.replace` from a root route into `(lists)`.** Without
  it the stack holds only the target, and Back slides forward. Keep moves within `/share/*` as
  `replace`, since a `push` leaves a share screen underneath.
- Use `goBack(parent)` from `src/lib/goBack.ts`, not `router.back()`. A plain back from a cold deep
  link lands on home with the list's params. A flow that makes a list ends with `openListOverHome`.
- To clear stray params on home use `navigation.setParams`. `router.setParams` targets the focused
  route.
- Opening a screen dismisses toasts older than 600ms. Raise a toast that should survive in the same
  tick as the navigation.

## Lists and items

Order rules are in [list types](../../docs/list-types.md#order).

- Item drafts seed once per item. After that `reconcileDraftField` decides what a refetch may
  change. **Never copy `itemQuery.data` into the inputs in an effect**: it overwrites typing.
- Both platforms render the list and the sync inbox as one reorderable list and pass `{from, to}` to
  `resolveDrop`. Neighbours are the rows the person can see, so a drop under a filter stays put.
- On native keep headings out of the reorder data. A header row desynced the library's cell layout.
- On web strip `role` and `tabIndex` from dnd-kit's `attributes` (`stripButtonRole`), or a `View`
  becomes a `<button>` around other buttons.
- Use `Avatar` for every person. Pass `user.avatarUrl` for the signed-in user and
  `userAvatarImageUrl(userId)` for others. Never draw initials by hand.
- `ShareListSheet` is the one share surface. Error copy at the edges comes from `errorCopy.ts`.

## Shares from other apps

- An iOS share can carry both a URL and text. Keep both through `/share` and the signed-out stash.
- CI and the web build never run the share extension. To debug one on a device, read the
  `client_share_intent` log line that `_layout.tsx` posts.
- Test a change to the extension with a real share on a TestFlight build.

## Patched libraries

Patches live in `/patches`. Before you bump one of these, check that upstream fixed the problem.

- **`react-native-reorderable-list`**: a finger lifted near the long-press mark could start a drag
  after the gesture ended and leave the screen unable to scroll. Drag start must check on the UI
  thread that the gesture is still live. The patch edits `src/` and both `lib/` builds; keep all
  three in step. It is plain JS, so it ships over the air.
- **`expo-share-intent`**, text: iOS puts a web share's text in `attributedContentText`, and
  upstream reads only attachments, so score grids vanished. Preferring text over the URL among the
  attachments does not help.
- **`expo-share-intent`**, timing: the hand-off runs in `viewDidAppear`. In `viewDidLoad`, iOS can
  drop the dismissal and leave a clear sheet over the app that swallows taps (upstream #231).
- The share patch edits the plugin's Swift template. A reused `ios/` directory keeps the old file,
  so build with `lim xcode build … --expo-force-prebuild`.

## iOS configuration

- **Declare a capability in `app.json` before enabling it in Apple's portal.** EAS reverts
  portal-only changes. The App Group must be in both `ios.entitlements` and the `expo-share-intent`
  plugin.
- **A native change bumps `version` in the same PR**, or the update crashes installed binaries. The
  `Runtime version guard` workflow checks this. See the [iOS
  pipeline](../../docs/ios-deploy-pipeline.md#runtime-version-policy-appversion-not-fingerprint).
- Setting `ios.infoPlist.CFBundleURLTypes` stops Expo from adding the `workshop` scheme, so list it
  there too. `npx expo config --type public` shows the result.
- Universal links need the path in the
  [Pages allow-list](../../functions/CLAUDE.md#aasa-path-allowlist). `check-architecture.mjs`
  compares it with the routes.

## Platform files

- Put a platform-only module in a `.web.ts` or `.native.ts` file beside the default one.
- Metro ignores platform extensions on a package `exports` target. Export a fixed `index.ts` that
  re-exports `./impl`, with `impl.web.ts` beside it, as `packages/api-client/src/storage` does.
- Import runtime values from a `@workshop/shared` subpath, never the barrel
  (`check-architecture.mjs`).
- Metro caches `EXPO_PUBLIC_*` values. Restart with `expo start --clear` after changing one.
- `babel-preset-expo` already adds `react-native-worklets/plugin`. Adding it again runs it twice.
- The preview proxy rejects cross-origin preflights, so web previews call the API at `/api` on the
  same origin. Keep that branch in `packages/api-client/src/config.ts`.
- Web polls every 15 seconds while visible (`useLivePollingInterval`). Native returns `false` on
  purpose to save battery.
- The web shell is `public/index.html`, because `web.output` is `single` and `+html.tsx` never runs.
  A new default OG tag there also needs its selector in `OG_META_SELECTORS`
  ([Pages guide](../../functions/CLAUDE.md#one-tag-per-property)).

## Sheets, motion and text

- **Open a second `Sheet` from the first one's `onClosed`.** Two overlapping `Modal`s leave iOS
  unable to take taps.
- `packages/ui/src/Sheet.tsx` owns keyboard handling. Keep the backdrop target a sibling behind the
  content: as a parent, iOS reads taps in a form as backdrop taps. Do not wrap a sheet form in
  `KeyboardStickyView`.
- Take durations from `motion.ts` and haptics from `haptics`. Fire haptics on the tap, not on the
  server's answer. `Switch`, `RadioRow`, `Chip` and `TagEditor` already tick. A hand-written
  transform checks `useReducedMotion()`.
- Reanimated `entering` also plays on first mount. Wrap a list in
  `LayoutAnimationConfig skipEntering`.
- Animate a view around `Pressable`, and use `AnimatedText` for text (`check-architecture.mjs`).
- **Set `lineHeight` with any custom `fontSize`.** iOS clips to the inherited 22px line box and web
  does not, so the bug is invisible on web. Emoji need about 1.3 times the font size.
  `check-architecture.mjs` catches literal sizes of 18 and up.
- `useColorScheme()` is `null` on the first web render. Test for `"light"` and fall back to dark.
- `Screen` is full width on web so the page scrolls at the window edge. Put `screenColumnStyle` on
  each scroll view's content, use `ScreenColumn` for fixed blocks and pass a FAB through `overlay`.
  Do not add a horizontal margin to the same block.
