// node --test scripts/pages-delivery.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  classifyChange,
  classifyPath,
  decide,
  evaluateReplay,
  expectedProjects,
  parseOtaLog,
  pickCheckRun,
  previewHost,
  renderMarkdown,
  verify,
  WATCH_PATHS,
} from "./pages-delivery.mjs";

const files = (...names) => names.map((filename) => ({ filename }));
const affected = (result) =>
  Object.entries(result.projects)
    .filter(([, value]) => value)
    .map(([name]) => name)
    .sort();

test("classifier: single-app, functions, shared inputs and no-build paths", () => {
  const cases = [
    [["apps/workshop/app/index.tsx"], ["workshop"]],
    [["apps/highscore/src/games/registry.ts"], ["highscore"]],
    [["functions/l/[slug].ts"], ["workshop"]],
    [["apps/highscore/functions/g/[token].ts"], ["highscore"]],
    [["packages/shared/src/auth.ts"], ["highscore", "workshop"]],
    [["pnpm-lock.yaml"], ["highscore", "workshop"]],
    [["package.json"], ["highscore", "workshop"]],
    [["patches/expo-share-intent.patch"], ["highscore", "workshop"]],
    [["apps/backend/src/app.ts"], []],
    [
      [
        "apps/backend/src/lib/gameCode/scorecards.ts",
        "apps/highscore/src/games/lib/nudges.test.ts",
        "docs/catalog-ops-runbook.md",
      ],
      [],
    ],
    [["apps/highscore/CLAUDE.md", "packages/ui/src/icon.test.tsx"], []],
    [["apps/highscore/public/help.md"], ["highscore"]],
    [["docs/decisions.md", "infra/lambda.tf", ".github/workflows/ci.yml"], []],
    [["scripts/new-build-step.mjs"], ["highscore", "workshop"]],
    [["some-new-root-file.json"], ["highscore", "workshop"]],
    [
      ["apps/workshop/app/a.tsx", "apps/highscore/app/b.tsx"],
      ["highscore", "workshop"],
    ],
  ];
  for (const [names, expected] of cases) {
    assert.deepEqual(affected(classifyChange(files(...names))), expected, names.join(","));
  }
  assert.equal(classifyChange(files("scripts/x.mjs")).reasons[0], "uncertain");
});

test("classifier: renames count both names", () => {
  const moved = [
    { filename: "apps/workshop/lib/x.ts", previous_filename: "apps/highscore/lib/x.ts" },
  ];
  assert.deepEqual(affected(classifyChange(moved)), ["highscore", "workshop"]);
  const intoDocs = [{ filename: "docs/old.ts", previous_filename: "packages/ui/src/old.ts" }];
  assert.deepEqual(affected(classifyChange(intoDocs)), ["highscore", "workshop"]);
});

test("classifier: incomplete pushes build everything", () => {
  assert.deepEqual(affected(classifyChange([])), ["highscore", "workshop"]);
  assert.deepEqual(affected(classifyChange(files("apps/backend/a.ts"), { complete: false })), [
    "highscore",
    "workshop",
  ]);
  assert.deepEqual(classifyChange(null).reasons, ["incomplete"]);
});

test("classifier: broad mode expects both projects, classified mode only affected", () => {
  const backendOnly = classifyChange(files("apps/backend/a.ts"));
  assert.deepEqual(expectedProjects(backendOnly), []);
  assert.deepEqual(expectedProjects(backendOnly, { workshop: "broad", highscore: "broad" }), [
    "workshop",
    "highscore",
  ]);
  assert.deepEqual(expectedProjects(backendOnly, { workshop: "classified", highscore: "broad" }), [
    "highscore",
  ]);
  const workshopOnly = classifyChange(files("functions/og/[name].ts"));
  assert.deepEqual(
    expectedProjects(workshopOnly, { workshop: "classified", highscore: "classified" }),
    ["workshop"],
  );
});

// Cloudflare watch-path globs: "*" spans directories; exclude wins.
const cfMatch = (pattern, path) =>
  new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`).test(path);
const cfBuilds = (project, path) =>
  WATCH_PATHS[project].include.some((p) => cfMatch(p, path)) &&
  !WATCH_PATHS[project].exclude.some((p) => cfMatch(p, path));

test("Cloudflare watch paths agree with the classifier", () => {
  const sample = [
    "apps/workshop/app/index.tsx",
    "apps/highscore/functions/g/[token].ts",
    "apps/highscore/CLAUDE.md",
    "apps/workshop/public/readme.md",
    "functions/CLAUDE.md",
    "apps/highscore/src/games/lib/nudges.test.ts",
    "packages/shared/src/rules.test.tsx",
    "functions/_lib/og.ts",
    "packages/ui/src/share.ts",
    "pnpm-lock.yaml",
    "apps/backend/src/app.ts",
    "docs/notes.md",
    "README.md",
    "infra/lambda.tf",
    ".github/workflows/deploy-pages.yml",
    "scripts/check-og.mjs",
    "tsconfig.base.json",
    "unknown.txt",
  ];
  for (const path of sample) {
    for (const project of ["workshop", "highscore"]) {
      assert.equal(
        cfBuilds(project, path),
        classifyPath(path).projects.includes(project),
        `${project} ${path}`,
      );
    }
  }
});

const ok = (marker) => ({ status: "completed", conclusion: "success", marker });

test("decide: own deployment live", () => {
  assert.deepEqual(decide({ own: ok("m1"), live: "m1", previous: "m0" }), {
    state: "live",
    ok: true,
    terminal: true,
    evidence: "exact",
  });
  assert.equal(decide({ own: ok("m1"), live: "m1", previous: "m1" }).evidence, "equivalent");
});

test("decide: superseded commit is live only through a newer successful deployment", () => {
  const own = { status: "in_progress", conclusion: null };
  const newer = [{ sha: "b".repeat(40), run: ok("m2") }];
  const result = decide({ own, newer, live: "m2" });
  assert.equal(result.state, "live-via-newer");
  assert.equal(result.coveredBy, "b".repeat(40));
  // Cancelled by Cloudflare in favour of the newer build is the same case.
  assert.equal(
    decide({ own: { status: "completed", conclusion: "cancelled" }, newer, live: "m2" }).state,
    "live-via-newer",
  );
});

test("decide: a newer unrelated commit never excuses an unverified deployment", () => {
  const own = { status: "in_progress", conclusion: null };
  // Newer commit exists but has no build of this project.
  assert.equal(decide({ own, newer: [{ sha: "c", run: null }], live: "m0" }).state, "pending");
  // Newer build still running.
  assert.equal(
    decide({
      own,
      newer: [{ sha: "c", run: { status: "in_progress", conclusion: null } }],
      live: "m0",
    }).ok,
    false,
  );
  // Newer build succeeded but production serves something else.
  assert.equal(decide({ own, newer: [{ sha: "c", run: ok("m2") }], live: "m0" }).state, "pending");
  // Newer build failed.
  assert.equal(
    decide({
      own,
      newer: [{ sha: "c", run: { status: "completed", conclusion: "failure", marker: null } }],
      live: "m0",
    }).terminal,
    false,
  );
});

test("decide: failure is terminal even when a newer deployment is live", () => {
  const own = { status: "completed", conclusion: "failure" };
  const result = decide({ own, newer: [{ sha: "c", run: ok("m2") }], live: "m2" });
  assert.equal(result.state, "build-failed");
  assert.equal(result.ok, false);
  assert.equal(result.terminal, true);
});

test("decide: rollback or unpromoted build is not live", () => {
  const rolledBack = decide({ own: ok("m1"), live: "m0", previous: "m0" });
  assert.equal(rolledBack.state, "built-not-live");
  assert.match(rolledBack.detail, /previous deployment/);
  assert.equal(decide({ own: ok("m1"), live: null }).detail, "production marker unavailable");
  assert.equal(decide({ own: ok(null), live: "m1" }).detail, "deployment marker unavailable");
  assert.equal(decide({ own: null, expected: false, live: null }).state, "not-expected");
});

test("check runs: pick the newest Cloudflare run for the project and validate its host", () => {
  const run = (id, project, host) => ({
    id,
    app: { slug: "cloudflare-workers-and-pages" },
    status: "completed",
    conclusion: "success",
    completed_at: "2026-12-15T01:14:24Z",
    details_url: `https://dash.cloudflare.com/?to=/x/pages/view/${project}/abc`,
    output: { summary: `<a href='https://${host}'>https://${host}</a>` },
  });
  const runs = [
    run(1, "workshop", "aaaa1111.workshop-a2v.pages.dev"),
    run(3, "workshop", "cccc3333.workshop-a2v.pages.dev"),
    run(2, "highscore", "bbbb2222.highscore.pages.dev"),
    { ...run(4, "workshop", "dddd.workshop-a2v.pages.dev"), app: { slug: "other" } },
  ];
  assert.equal(pickCheckRun(runs, "workshop").previewHost, "cccc3333.workshop-a2v.pages.dev");
  assert.equal(pickCheckRun(runs, "highscore").id, 2);
  assert.equal(pickCheckRun([], "highscore"), null);
  assert.equal(previewHost("https://evil.example/x.highscore.pages.dev", "highscore"), null);
  assert.equal(
    previewHost("<a href='https://abcd.workshop-a2v.pages.dev.evil.example'>", "workshop"),
    null,
  );
  assert.equal(previewHost("https://abcd1234.workshop-a2v.pages.dev", "highscore"), null);
});

// Fake GitHub: a linear main with per-commit check runs that can change over time.
function fakeGitHub({ head, chain, files = ["packages/ui/src/index.ts"], runs }) {
  let tick = 0;
  return {
    repo: "o/r",
    tick: () => tick++,
    async request(path) {
      if (path.endsWith(`/commits/${head}`)) {
        return {
          sha: head,
          parents: [{ sha: "p".repeat(40) }],
          files: files.map((filename) => ({ filename })),
        };
      }
      if (path.includes("/compare/")) {
        return {
          status: chain.length ? "ahead" : "identical",
          commits: chain.map((sha) => ({ sha })),
        };
      }
      throw new Error(`unexpected ${path}`);
    },
    async checkRuns(sha) {
      return runs(sha, tick);
    },
  };
}
const SHA = "a".repeat(40);
const NEWER = "b".repeat(40);
const run = (conclusion, host, status = "completed") => ({
  id: 1,
  status,
  conclusion,
  completedAt: "2026-12-15T00:00:00Z",
  previewHost: host,
});

test("verify: an app-only push needs no check or marker for the other app", async () => {
  const github = fakeGitHub({
    head: SHA,
    chain: [],
    files: ["apps/highscore/src/admin/TaskPage.tsx"],
    runs: () => ({ highscore: run("success", "own.highscore.pages.dev") }),
  });
  const result = await verify({
    github,
    sha: SHA,
    timeoutMs: 0,
    log: () => {},
    markerOf: async (host) => {
      assert.match(host, /highscore/);
      return "current";
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.projects.workshop.result.state, "not-expected");
  assert.equal(result.projects.highscore.result.state, "live");
});

test("verify: a docs-only push never waits for Cloudflare", async () => {
  const github = fakeGitHub({
    head: SHA,
    chain: [],
    files: ["docs/recovery-runbook.md"],
    runs: () => assert.fail("unexpected check lookup"),
  });
  const result = await verify({ github, sha: SHA, timeoutMs: 0, log: () => {} });
  assert.equal(result.ok, true);
  assert.match(renderMarkdown(result), /workshop \| not required \| - \| not-expected/);
});

test("verify: compare a multi-commit push even when its tip is docs only", async () => {
  const before = "c".repeat(40);
  const github = fakeGitHub({ head: SHA, chain: [], files: ["README.md"], runs: () => ({}) });
  const request = github.request;
  github.request = async (path) =>
    path.endsWith(`/compare/${before}...${SHA}`)
      ? { status: "ahead", total_commits: 2, files: files("apps/workshop/index.ts", "README.md") }
      : request(path);
  const result = await verify({
    github,
    sha: SHA,
    before,
    timeoutMs: 0,
    log: () => {},
    markerOf: async () => null,
  });
  assert.equal(result.ok, false);
  assert.equal(result.projects.workshop.result.state, "pending");
  assert.equal(result.projects.highscore.result.state, "not-expected");
});

test("verify: require both projects on new branches, large pushes and truncated ranges", async () => {
  const base = "c".repeat(40);
  for (const [before, count, size] of [
    ["0".repeat(40), 1, 1],
    [base, 20, 1],
    [base, 2, 300],
  ]) {
    const github = fakeGitHub({ head: SHA, chain: [], files: ["README.md"], runs: () => ({}) });
    const request = github.request;
    github.request = async (path) => {
      assert(!path.includes("0".repeat(40)));
      return path.endsWith(`/compare/${base}...${SHA}`)
        ? {
            status: "ahead",
            total_commits: count,
            files: Array(size).fill({ filename: "README.md" }),
          }
        : request(path);
    };
    const result = await verify({
      github,
      sha: SHA,
      before,
      timeoutMs: 0,
      log: () => {},
      markerOf: async () => null,
    });
    assert.equal(result.ok, false);
    assert.equal(result.projects.workshop.expected, true);
    assert.equal(result.projects.highscore.expected, true);
  }
});

test("verify: both projects live, superseded project covered by its newer build", async () => {
  const github = fakeGitHub({
    head: SHA,
    chain: [NEWER],
    runs: (sha) =>
      sha === SHA
        ? {
            workshop: run("success", "own.workshop-a2v.pages.dev"),
            highscore: run(null, null, "in_progress"),
          }
        : sha === NEWER
          ? {
              workshop: run("success", "new.workshop-a2v.pages.dev"),
              highscore: run("success", "new.highscore.pages.dev"),
            }
          : {},
  });
  const markers = {
    "own.workshop-a2v.pages.dev": "w1",
    "new.workshop-a2v.pages.dev": "w2",
    "workshop-a2v.pages.dev": "w1",
    "new.highscore.pages.dev": "h2",
    "highscore.live": "h2",
  };
  const result = await verify({
    github,
    sha: SHA,
    timeoutMs: 1000,
    pollMs: 1,
    log: () => {},
    markerOf: async (host) => markers[host] ?? null,
  });
  assert.equal(result.ok, true);
  assert.equal(result.projects.workshop.result.state, "live");
  assert.equal(result.projects.highscore.result.state, "live-via-newer");
  assert.equal(result.projects.highscore.supersededBy, NEWER);
  assert.equal(result.projects.highscore.shadowAffected, true);
  assert.equal(result.projects.highscore.expected, true);
});

test("verify: newer commit without a live build leaves the commit unverified", async () => {
  const github = fakeGitHub({
    head: SHA,
    chain: [NEWER],
    runs: (sha) =>
      sha === SHA
        ? {
            workshop: run(null, null, "in_progress"),
            highscore: run("success", "own.highscore.pages.dev"),
          }
        : { workshop: run("failure", null), highscore: run("success", "new.highscore.pages.dev") },
  });
  const markers = {
    "workshop-a2v.pages.dev": "w0",
    "own.highscore.pages.dev": "h1",
    "highscore.live": "h1",
  };
  const result = await verify({
    github,
    sha: SHA,
    timeoutMs: 30,
    pollMs: 5,
    log: () => {},
    markerOf: async (host) => markers[host] ?? null,
  });
  assert.equal(result.ok, false);
  assert.equal(result.projects.workshop.result.state, "pending");
  assert.equal(result.projects.highscore.result.state, "live");
});

test("verify: a build that becomes live during polling passes", async () => {
  let live = "w0";
  const github = fakeGitHub({
    head: SHA,
    chain: [],
    runs: () => ({
      workshop: run("success", "own.workshop-a2v.pages.dev"),
      highscore: run("success", "own.highscore.pages.dev"),
    }),
  });
  let calls = 0;
  const markerOf = async (host) => {
    if (host === "workshop-a2v.pages.dev" && ++calls === 2) live = "w1";
    return {
      "own.workshop-a2v.pages.dev": "w1",
      "workshop-a2v.pages.dev": live,
      "own.highscore.pages.dev": "h1",
      "highscore.live": "h1",
    }[host];
  };
  const result = await verify({
    github,
    sha: SHA,
    timeoutMs: 1000,
    pollMs: 1,
    log: () => {},
    markerOf,
  });
  assert.equal(result.ok, true);
  assert.equal(result.projects.workshop.result.state, "live");
});

test("OTA log parsing keeps only runtime, platforms and time", () => {
  const log = [
    "2026-12-15T01:16:29.4100538Z ✔ Published!",
    "2026-12-15T01:16:29.4896533Z Branch             production",
    "2026-12-15T01:16:29.4896925Z Runtime version    1.3.2",
    "2026-12-15T01:16:29.4897206Z Platform           android, ios",
    "2026-12-15T01:16:29.4897590Z Update group ID    9f905e2a-85ff-458e-b075-33919d180ed0",
    "2026-12-15T01:17:29.0000000Z Runtime version    1.3.1",
    "2026-12-15T01:17:29.0000001Z Platform           ios, toaster",
    "2026-12-15T01:17:29.0000002Z Runtime version    $(curl evil) secret=abc",
  ].join("\n");
  assert.deepEqual(parseOtaLog(log), [
    { runtime: "1.3.2", platforms: ["android", "ios"], at: "2026-12-15T01:16:29.4896925Z" },
    { runtime: "1.3.1", platforms: ["ios"], at: "2026-12-15T01:17:29.0000000Z" },
  ]);
  assert.doesNotMatch(JSON.stringify(parseOtaLog(log)), /9f905e2a|secret/);
});

test("replay: a skipped project must keep the latest relevant build", () => {
  const commit = (sha, names, runs) => ({
    sha,
    classified: classifyChange(files(...names)),
    runs,
  });
  const both = (w, h, completedAt = "2026-12-15T00:02:00Z") => ({
    workshop: { conclusion: "success", completedAt, marker: w },
    highscore: { conclusion: "success", completedAt, marker: h },
  });
  const commits = [
    commit("c1", ["packages/shared/a.ts"], both("w1", "h1")),
    commit("c2", ["apps/workshop/a.tsx"], both("w2", "h1")),
    commit("c3", ["apps/backend/a.ts"], {
      workshop: { conclusion: "in_progress", completedAt: null, marker: null },
      highscore: both("w2", "h1").highscore,
    }),
    commit("c4", ["apps/workshop/b.tsx"], both("w4", "h9")),
  ];
  const verifications = ["c2", "c3", "c4"].map((sha, i) => ({
    id: i,
    sha,
    createdAt: "2026-12-15T00:00:00Z",
    updatedAt: "2026-12-15T00:03:00Z",
    conclusion: "success",
  }));
  const result = evaluateReplay(commits, verifications);
  const bySha = Object.fromEntries(result.rows.map((row) => [row.sha, row.projects]));
  assert.equal(bySha.c2.highscore.shadow, "skip-identical");
  assert.equal(bySha.c2.highscore.baseline, "c1");
  assert.equal(bySha.c3.workshop.shadow, "skip-unverifiable");
  assert.equal(bySha.c3.workshop.superseded, true);
  assert.equal(bySha.c4.highscore.shadow, "skip-mismatch");
  assert.equal(bySha.c2.workshop.changed, true);
  assert.equal(bySha.c2.highscore.changed, false);
  assert.equal(bySha.c4.workshop.changed, true);
  assert.equal(result.totals.highscore.skipMismatch, 1);
  assert.equal(result.totals.workshop.build, 2);
  assert.equal(result.totals.workshop.deployedP50, 120);
  assert.equal(result.actionP90, 180);
});

test("summary renders supersession, endpoints and OTA runtimes", () => {
  const markdown = renderMarkdown({
    sha: SHA,
    ok: true,
    pushedAt: "2026-12-15T00:00:00Z",
    endpoints: { og: "success", aasa: "success" },
    projects: {
      workshop: {
        check: { status: "completed", conclusion: "success", completedAt: "2026-12-15T00:02:00Z" },
        result: { state: "live", evidence: "exact" },
        shadowAffected: true,
      },
      highscore: {
        check: null,
        result: { state: "live-via-newer", evidence: "exact" },
        supersededBy: NEWER,
        shadowAffected: false,
      },
    },
    ota: {
      highscore: {
        state: "success",
        published: [{ runtime: "1.3.2", platforms: ["android", "ios"] }],
      },
      workshop: { state: "not-triggered" },
    },
  });
  assert.match(
    markdown,
    /\| workshop \| completed\/success \| 120 \| live \| exact \| build \| success \| success \|/,
  );
  assert.match(markdown, /superseded, live via `bbbbbbb`/);
  assert.match(markdown, /\| highscore \| success \| 1\.3\.2 \| android, ios \|/);
});

test("deploy-pages keeps both raster OG and AASA checks and the live-revision verifier", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/deploy-pages.yml", import.meta.url),
    "utf8",
  );
  for (const needle of [
    "node scripts/check-og.mjs",
    '"https://workshop-a2v.pages.dev/"',
    '"https://highscore.live/"',
    "Q65U6C65ZZ.dev.josh.workshop",
    "Q65U6C65ZZ.live.highscore.app",
    "node scripts/pages-delivery.mjs verify",
    "github.event.before",
    "node scripts/pages-delivery.mjs summarize",
  ]) {
    assert(workflow.includes(needle), needle);
  }
  assert.doesNotMatch(workflow, /main moved to/);
  // No second deployer: only comments may mention wrangler.
  assert.doesNotMatch(workflow, /^[^\n#]*wrangler/m);
});
