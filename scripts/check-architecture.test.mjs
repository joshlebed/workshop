import assert from "node:assert/strict";
import test from "node:test";
import { checkSource, inspectSource } from "./check-architecture.mjs";
import { findings } from "./review-changes.mjs";

test("packages and apps share contracts without importing other apps", () => {
  const client = "packages/api-client/src/fetch.ts";
  const app = "apps/workshop/src/view.tsx";
  assert.match(
    checkSource(client, 'export * from "../../../apps/backend/src/app"')[0],
    /fetch.ts:1.*packages/,
  );
  assert.match(checkSource(app, 'import("../../highscore/src/theme")')[0], /packages/);
  assert.deepEqual(checkSource(app, 'import {x} from "./thing"'), []);
  assert.deepEqual(checkSource(client, 'import type { User } from "@workshop/shared"'), []);
});

test("edge runtime stays self-contained", () => {
  for (const file of ["functions/card.ts", "apps/highscore/functions/card.ts"]) {
    assert.match(
      checkSource(file, 'import { userSchema } from "@workshop/shared/auth"')[0],
      /Pages/,
    );
    assert.match(checkSource(file, 'require("@workshop/ui")')[0], /Pages/);
    assert.deepEqual(
      checkSource(file, 'import type { User } from "@workshop/shared"; import "./_lib/og.js"'),
      [],
    );
  }
});

test("retired list score imports include aliases and multiline re-exports", () => {
  const file = "apps/highscore/src/games/model.ts";
  for (const name of ["ListSummary", "ListItemsResponse"]) {
    assert.match(
      checkSource(file, `export type {\n ${name} as T } from "@workshop/shared"`)[0],
      /model.ts:2.*MyGame/,
    );
  }
  assert.deepEqual(checkSource(file, 'import type { MyGame } from "@workshop/shared/games"'), []);
});

test("auth hooks keep parsed responses and ignore only sign-out", () => {
  const file = "apps/highscore/src/hooks/useAuth.tsx";
  assert.match(
    checkSource(
      file,
      'import {apiRequest as read} from "@workshop/api-client/api"; read<User>(params)',
    )[0],
    /apiRequestParsed/,
  );
  assert.match(
    checkSource(file, 'const x = await apiRequest({path:"/v1/auth/signout"})')[0],
    /apiRequestParsed/,
  );
  assert.match(checkSource(file, "const x = body as AuthResponse")[0], /schema/);
  assert.deepEqual(
    checkSource(
      file,
      'await apiRequest({path:"/v1/auth/signout"}); apiRequestParsed({schema: meSchema, path:"/v1/auth/me"})',
    ),
    [],
  );
});

const fails = (file, text, pattern) => {
  const errors = checkSource(file, text);
  assert.equal(errors.length, 1, `${file}: ${text}\n${errors.join("\n")}`);
  assert.match(errors[0], pattern);
};
const passes = (file, text) => assert.deepEqual(checkSource(file, text), [], text);

test("resolves package names, relative paths and app aliases", () => {
  const app = "apps/highscore/src/games/screens/Board.tsx";
  fails(app, 'import "@/../../workshop/src/theme"', /Board.tsx:1 Move reusable code/);
  passes(app, 'import { tokens } from "@/theme"; import x from "../lib/share"');
  fails(
    "packages/shared/src/rules.ts",
    'import { Button } from "../../ui/src/Button"',
    /shared holds contracts.*@workshop\/ui/,
  );
  passes("packages/shared/src/rules.ts", 'import { gameSchema } from "./games.js"');
});

test("shared cannot depend on UI or transport, and transport cannot depend on UI", () => {
  const shared = "packages/shared/src/rules.ts";
  for (const [text, replacement] of [
    ['import { haptics } from "@workshop/ui"', /move the caller into @workshop\/ui or the app/],
    ['import type { ApiRequest } from "@workshop/api-client/api"', /into @workshop\/api-client/],
    ['export { apiRequest } from "@workshop/api-client/api"', /into @workshop\/api-client/],
    ['const ui = require("@workshop/ui")', /@workshop\/ui/],
  ]) {
    fails(shared, text, replacement);
  }
  const client = "packages/api-client/src/session.ts";
  fails(client, 'import { confirm } from "@workshop/ui"', /Return data or a callback/);
  fails(client, 'await import("../../ui/src/Toast")', /owns transport/);
  passes(client, 'import { authResponseSchema } from "@workshop/shared/auth"; import "./storage"');
  // UI's Google sign-in button calls the transport's OAuth hook.
  passes(
    "packages/ui/src/GoogleSignInButton/impl.tsx",
    'import { type GoogleSignInResult, useGoogleSignIn } from "@workshop/api-client/oauth/google";',
  );
});

test("HighScore takes visuals from its theme and only behavior from @workshop/ui", () => {
  const file = "apps/highscore/src/games/screens/Board.tsx";
  fails(file, 'import { Button } from "@workshop/ui"', /Import it from "@\/theme"/);
  fails(
    file,
    'import {\n  haptics,\n  Text as UIText,\n} from "@workshop/ui"',
    /Board.tsx:3 .*Text/,
  );
  fails(file, 'import type { Tokens } from "@workshop/ui"', /Tokens.*@\/theme/);
  fails(file, 'export { Card } from "@workshop/ui"', /Card/);
  fails(file, 'import * as UI from "@workshop/ui"', /named helpers/);
  fails(file, 'export * from "@workshop/ui"', /named helpers/);
  fails(file, 'import ui = require("@workshop/ui")', /named helpers/);
  fails(file, 'import { Button } from "@workshop/ui/src/Button"', /named helpers/);
  fails(file, 'import { Sheet } from "../../../../../packages/ui/src/Sheet"', /named helpers/);
  passes(
    file,
    [
      'import { confirm, formatRelative, GoogleSignInButton, haptics } from "@workshop/ui";',
      'import { goBack, openExternalUrl, REORDER_ACTIVATION, REORDER_AUTOSCROLL } from "@workshop/ui";',
      'export { copyToClipboard } from "@workshop/ui/clipboard";',
      'import { goBack as back } from "@workshop/ui/navigation";',
      'export { neighborsForOrderedReorder } from "@workshop/ui/reorder";',
      'import { shareOrCopyLink } from "@workshop/ui/share";',
    ].join("\n"),
  );
  passes("apps/workshop/src/screens/Lists.tsx", 'import { Button, Text } from "@workshop/ui"');
});

test("HighScore shares only the charts and pull-to-refresh, bound in its theme", () => {
  const theme = "apps/highscore/src/theme/charts.tsx";
  const charts =
    'import { BarChart, type ChartLook, HorizontalBars, StackedAreaChart } from "@workshop/ui/charts"';
  const pull =
    'import { PullToRefresh, type PullToRefreshLook } from "@workshop/ui/pull-to-refresh"';
  passes(theme, charts);
  passes(theme, pull);
  // Screens would get a chart with no look, so they go through the theme.
  fails("apps/highscore/src/admin/AnalyticsPanel.tsx", charts, /from "@\/theme"/);
  fails("apps/highscore/src/games/screens/Inbox.tsx", pull, /from "@\/theme"/);
  // Neither subpath is a way in for anything else, nor is the barrel.
  for (const name of ["Button", "Sheet", "Toast", "EmptyState", "tokens"]) {
    fails(theme, `import { ${name} } from "@workshop/ui/charts"`, new RegExp(`share ${name}`));
  }
  fails(theme, 'import * as Charts from "@workshop/ui/charts"', /named pieces/);
  fails(theme, 'export * from "@workshop/ui/pull-to-refresh"', /named pieces/);
  fails(theme, 'import { BarChart } from "@workshop/ui"', /BarChart/);
  fails(
    theme,
    'import { x } from "../../../../packages/ui/src/unthemed/BarChart"',
    /named helpers/,
  );
  passes("apps/workshop/src/screens/AdminAnalytics.tsx", 'import { BarChart } from "@workshop/ui"');
});

test("code both apps draw with cannot reach either app's theme", () => {
  const file = "packages/ui/src/unthemed/BarChart.tsx";
  passes(file, 'import { View } from "react-native"; import type { ChartLook } from "./chartLook"');
  for (const source of [
    'import { tokens } from "../theme"',
    'import type { Tokens } from "../theme"',
    'import { Text } from "../Text"',
    'import { tokens } from "@workshop/ui"',
    'import { clampScore } from "@workshop/shared/games"',
    'const { tokens } = require("../theme")',
  ]) {
    fails(file, source, /look prop/);
  }
});

test("Metro bundles load shared values from subpaths, never the barrel", () => {
  const file = "apps/workshop/src/api/lists.ts";
  fails(
    file,
    'import { SHARED_TYPES_VERSION } from "@workshop/shared"',
    /lists.ts:1 .*Import SHARED_TYPES_VERSION from "@workshop\/shared\/constants"/,
  );
  fails(
    file,
    'import {\n  type List,\n  formatScoreValue,\n} from "@workshop/shared"',
    /lists.ts:3 .*"@workshop\/shared\/games"/,
  );
  fails(file, 'import { legacyThing } from "@workshop/shared"', /Move legacyThing to a subpath/);
  fails(file, 'export { formatScoreValue } from "@workshop/shared"', /shared\/games/);
  fails(file, 'export * from "@workshop/shared"', /barrel/);
  fails(file, 'import shared = require("@workshop/shared")', /barrel/);
  fails(file, 'const shared = await import("@workshop/shared")', /barrel/);
  fails("packages/ui/src/Badge.tsx", 'import { X } from "../../shared/src/index"', /barrel/);
  fails(
    "apps/highscore/src/lib/x.ts",
    'import S from "@workshop/shared"',
    /a default import from the @workshop\/shared barrel\. Import named values/,
  );
  for (const text of [
    'import type { List, User } from "@workshop/shared"',
    'import { type List, type User } from "@workshop/shared"',
    'export type { List } from "@workshop/shared"',
    'import type shared = require("@workshop/shared")',
    'type Shared = typeof import("@workshop/shared")',
    'import { SHARED_TYPES_VERSION } from "@workshop/shared/constants"',
  ]) {
    passes(file, text);
  }
  // Backend and shared use NodeNext and are not bundled by Metro.
  passes(
    "apps/backend/src/routes/v1/lists.ts",
    'import { SHARED_TYPES_VERSION } from "@workshop/shared"; import { db } from "../../db/client.js"',
  );
  passes(
    "packages/shared/src/index.ts",
    'export * from "./constants.js"; export * from "./types.js"',
  );
  // Platform-variant entry: a fixed export with a relative implementation hop.
  passes(
    "packages/api-client/src/storage/index.ts",
    'export { getItem, removeItem, setItem } from "./impl";',
  );
});

test("auth endpoints need a parsed response in every client module", () => {
  // A new session module with a renamed import and a claimed auth type.
  const session = "packages/api-client/src/sessionRefresh.ts";
  fails(
    session,
    'import { apiRequest as send } from "./api";\nconst r = await send<AuthResponse>({ method: "POST", path: "/v1/auth/refresh" });',
    /sessionRefresh.ts:2 Use apiRequestParsed with authResponseSchema/,
  );
  fails(
    "apps/highscore/src/hooks/useSession.ts",
    `import * as api from "@workshop/api-client/api";\napi.apiRequest({ path: \`/v1/auth/\${kind}\`, token })`,
    /useSession.ts:2 .*apiRequestParsed/,
  );
  fails(
    "apps/workshop/src/lib/whoami.ts",
    `fetch(\`\${API_BASE}/v1/auth/me\`, { headers })`,
    /through the API client/,
  );
  fails(
    "apps/workshop/src/api/profile.ts",
    'apiRequest<{ user: User }>({ method: "PATCH", path: "/v1/users/me" })',
    /apiRequest<User> claims an auth shape/,
  );
  passes(
    session,
    'import { apiRequestParsed as parsed } from "./api";\nawait parsed({ schema: authResponseSchema, path: "/v1/auth/refresh" })',
  );
  passes(
    "apps/workshop/src/api/members.ts",
    'apiRequest<{ ok: true }>({ path: "/v1/users/me/settings" }); fetch(url)',
  );
  // Transport tests and the backend address auth paths directly.
  passes("packages/api-client/src/api.test.ts", 'apiRequest({ path: "/v1/auth/refresh" })');
  passes("apps/backend/src/routes/v1/auth.ts", 'apiRequest<AuthResponse>({ path: "/v1/auth/me" })');
});

test("no module can gain an unchecked apiRequest response", () => {
  const release = "apps/highscore/src/api/release.ts";
  const claim = (type) => `apiRequest<${type}>({ path: "/v1/x" });`;
  const five = ["A", "B", "C", "D", "E"].map(claim).join("\n");
  fails(release, five, /release.ts:5 .*allows 4 unchecked.*apiRequestParsed/);
  const shrunk = inspectSource(release, [claim("A"), claim("unknown"), claim("B")].join("\n"));
  assert.deepEqual(shrunk.errors, []);
  assert.match(shrunk.notes[0], /from 4 to 2/);
  // A module that isn't listed, new ones included, may have none.
  const added = "apps/highscore/src/games/api/brandNew.ts";
  fails(added, claim("Thing"), /allows 0 unchecked apiRequest responses/);
  fails(added, 'const t: Thing = await apiRequest({ path: "/v1/x" });', /allows 0 unchecked/);
  passes(added, claim("unknown"));
});

test("tests get PGlite from createTestDb, apart from the named migration tests", () => {
  const route = "apps/backend/src/routes/v1/new.test.ts";
  const byHand = `import { PGlite as Pg } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
const db = drizzle(new Pg());`;
  fails(route, byHand, /new.test.ts:1 .*createTestDb/);
  fails(route, 'const { drizzle } = await import("drizzle-orm/pglite")', /createTestDb/);
  fails("apps/backend/src/test/otherDb.ts", byHand, /createTestDb/);
  passes(
    route,
    'import type { PGlite } from "@electric-sql/pglite"; import { createTestDb } from "../../test/createTestDb.js"',
  );
  for (const file of ["test/createTestDb.ts", "db/oneOrderMigration.test.ts"]) {
    passes(`apps/backend/src/${file}`, byHand);
  }
  assert.match(
    inspectSource("apps/backend/src/db/oneOrderMigration.test.ts", "").notes[0],
    /Remove it from handBuiltPglite/,
  );
});

test("review only added code and use right-side lines across hunks", () => {
  const patch = [
    "@@ -1,2 +1,3 @@",
    "-// biome-ignore old",
    " x as unknown as Y",
    "+// biome-ignore lint/rule: local reason",
    "+const y = 1",
    "@@ -14 +31,2 @@",
    "+value as unknown as Example",
    "+import { pickSuggestedScoreTarget } from './old'",
  ].join("\n");
  const files = [
    { filename: "code.ts", patch },
    { filename: "note.md", patch },
    { filename: "no-patch.ts" },
  ];
  assert.deepEqual(
    findings(files).map((x) => x.line),
    [2, 31, 32],
  );
});
