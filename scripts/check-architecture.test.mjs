import assert from "node:assert/strict";
import test from "node:test";
import { checkSource } from "./check-architecture.mjs";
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
