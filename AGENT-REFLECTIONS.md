# Open tooling issues

Keep unresolved environment problems here. Remove entries as fixes land.

- **Headless Chromium can cancel Expo's image picker before `agent-browser upload`.**
  Expo removes the temporary file input on cancel, so a separate upload command can miss it.
  For upload checks, intercept the file input's `cancel` event in capture phase before clicking
  and let `upload` fire the real change event. Reload before checking cancellation. A CLI
  command that arms the file chooser and clicks in one operation would remove the race.

- **`react-native-mmkv` is preloaded in the HighScore 1.3.0 binary but cannot initialize.**
  Loading it throws `Failed to install Nitro: installJSIBindingsWithRuntime: was not called`
  (react-native-nitro-modules 0.35.9 on RN 0.88.1, Release simulator build, 2026-11-15), which
  is fatal at launch. Root cause not investigated — likely Nitro's TurboModule JSI-bindings hook
  against RN 0.88's prebuilt core. Until the next binary fixes or drops it, `deviceCache` uses
  NSUserDefaults and a test bans the import. Suggested fix: reproduce with
  `ns mobile build highscore` after adding `createMMKV()` to a screen, then bump or patch
  nitro/mmkv in the next native release (or remove both from `package.json`).

- **`/v1/auth/*` rate limit (30/min per IP) starves parallel agents in one sandbox.** Every
  web page load spends one or two auth requests (dev sign-in, refresh), and all agents and
  Playwright runs share the sandbox's IP bucket, so a busy session lands pages on `/sign-in`
  with `RATE_LIMITED`. Workarounds: navigate in-app (`history.pushState` + `popstate`)
  instead of reloading, mint scratch users once per spec file, and the e2e helpers send each
  context's auth requests from its own loopback address. Fix idea: exempt `STAGE=local` from the auth
  family, or key it on user agent + IP in dev.
- **impeccable's `live` mode is awkward here.** `npx impeccable live` won't start at the
  repo root without choosing an app, then injects a script tag into
  `apps/workshop/public/index.html`; the skill's `live-server.mjs` 404s `/detect.js` on
  impeccable 4.8.2 (the npm package no longer ships it). What works: `npx impeccable
live-server --background` and inject its `detect.js` from Playwright; URL scans need
  `IMPECCABLE_BROWSER` pointed at Playwright's chromium with `--no-sandbox` (root).

- **Media search in the sandbox.** The backend wrapper resolves OpenAI and TypeSafe keys.
  Movie and book lookups can still lack service credentials. Use deterministic search
  fixtures in browser checks and avoid writing third-party keys into shared snapshots.
- **DevTools under root.** If Expo logs an Electron sandbox failure while web still works,
  distinguish the optional DevTools process from Metro before restarting the server.
- **CI dependency cache.** A truncated node_modules cache hit bypasses installation.
  Check a canary such as `@types/node/package.json` before trusting the cache hit.
- **Operator follow-up from the October rotation.** Confirm the TestFlight failure
  webhook in GitHub Actions was updated separately from SSM and verify the session
  secret rotation status with the operator. Never print values or initiate a rotation.
- **Workshop usability pass follow-ups.** The pass shipped in November 2026. Still open:
  - With the next native version, set `userInterfaceStyle` to `dark` in `apps/workshop/app.json`.
  - Operator: review the text in `apps/workshop/src/lib/legal.ts` and set the privacy policy URL
    in App Store Connect to `https://workshop-a2v.pages.dev/privacy`.
  - Check on a physical iPhone: VoiceOver, haptics, native drag, and a share that resumes after
    sign-in.
  - Not built: native swipe actions, arrow-key row navigation, grouped activity events, and an
    Undo toast that holds its timer on native.
