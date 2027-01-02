// node --test scripts/check-guide.test.mjs — Node built-ins only, like the
// scripts it covers, so it runs on the dependency-free docs-only CI path.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { anchors, checkGuides, findAreaGuides, sectionReferences, slug } from "./check-guide.mjs";
import {
  APP_CONTEXT,
  contextDirFor,
  loadDesignContext,
  parseApp,
  repoRoot,
  SKILL_DIRS,
} from "./design-context.mjs";

const WRAPPER = join(repoRoot, "scripts", "design-context.mjs");
const APPS = Object.keys(APP_CONTEXT);
const PLACEHOLDER = /\{\{|\}\}|<[a-z|]+>|\[TODO\]|\.\.\./i;

/** A throwaway repo with the given files; AGENTS.md links to CLAUDE.md. */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "check-guide-"));
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), body);
  }
  symlinkSync("CLAUDE.md", join(root, "AGENTS.md"));
  return root;
}

function errorsIn(files) {
  const root = fixture(files);
  try {
    return checkGuides(root).errors;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** name -> size + mtime for every file in the briefs' directories and `.impeccable`. */
function snapshot() {
  const state = {};
  for (const dir of Object.values(APP_CONTEXT)) {
    for (const name of readdirSync(dir)) {
      const stat = statSync(join(dir, name));
      if (stat.isFile()) state[join(dir, name)] = `${stat.size}:${stat.mtimeMs}`;
    }
    for (const extra of [".impeccable", "PRODUCT.md", "DESIGN.md"]) {
      state[`exists:${join(dir, extra)}`] = readdirSync(dir).includes(extra);
    }
  }
  return state;
}

function runWrapper(args, cwd = repoRoot) {
  return spawnSync(process.execPath, [relative(cwd, WRAPPER), ...args], { cwd, encoding: "utf8" });
}

test("slugs match GitHub heading anchors", () => {
  assert.equal(slug("Design context"), "design-context");
  assert.equal(
    slug("Theme (`src/theme/`) — the only source of visual tokens"),
    "theme-srctheme--the-only-source-of-visual-tokens",
  );
  assert.equal(slug("App Review 1.0 (9) rejection fixes"), "app-review-10-9-rejection-fixes");
  const found = anchors("# A\n## A\n```md\n## Fenced\n```\n### [Linked](x.md) B\n");
  assert.deepEqual([...found], ["a", "a-1", "linked-b"]);
});

test("guide links fail on missing headings and pass on real ones", () => {
  const ok = errorsIn({
    "CLAUDE.md": "[a](apps/a/CLAUDE.md#setup) [self](#index)\n# Index\n",
    "apps/a/CLAUDE.md": "# Setup\nSee [index](../../CLAUDE.md#index).\n",
  });
  assert.deepEqual(ok, []);
  const broken = errorsIn({
    "CLAUDE.md": "[a](apps/a/CLAUDE.md#set-up) [self](#gone)\n# Index\n",
    "apps/a/CLAUDE.md": "# Setup\n```\n[not a link](missing.md)\n```\n",
  });
  assert.deepEqual(broken, [
    "CLAUDE.md links to missing heading apps/a/CLAUDE.md#set-up. Match the heading text.",
    "CLAUDE.md links to missing heading #gone. Match the heading text.",
  ]);
});

test("missing and unlinked area guides fail", () => {
  assert.deepEqual(errorsIn({ "CLAUDE.md": "[gone](apps/gone/CLAUDE.md)\n" }), [
    "CLAUDE.md links to missing area guide apps/gone/CLAUDE.md. Restore it or drop the link.",
  ]);
  assert.deepEqual(errorsIn({ "CLAUDE.md": "# Index\n", "infra/CLAUDE.md": "# Infra\n" }), [
    'infra/CLAUDE.md is not linked from CLAUDE.md. Add it to "Where changes belong".',
  ]);
  assert.deepEqual(errorsIn({ "CLAUDE.md": "[x](docs/missing.md)\n" }), [
    "CLAUDE.md links to missing docs/missing.md. Update the link or remove obsolete guidance.",
  ]);
});

test("a guide over its word limit fails", () => {
  const files = (words) => ({
    "CLAUDE.md": "[a](apps/workshop/CLAUDE.md) [b](infra/CLAUDE.md)\n",
    "apps/workshop/CLAUDE.md": "word ".repeat(words.workshop),
    "infra/CLAUDE.md": "word ".repeat(words.infra),
  });
  assert.deepEqual(errorsIn(files({ workshop: 1_800, infra: 1_500 })), []);
  assert.deepEqual(
    errorsIn(files({ workshop: 1_801, infra: 1_501 })).map((error) => error.split(".md has ")[1]),
    [1_801, 1_501].map(
      (words) =>
        `${words} words and its limit is ${words - 1}. Cut what the code shows or turn a rule into a check.`,
    ),
  );
});

test("section references are found in every form, wrapped or not", () => {
  const sections = (source) => sectionReferences(source).map((found) => found.sections);
  assert.deepEqual(sections('// root CLAUDE.md → "Links".'), [["Links"]]);
  assert.deepEqual(sections('// (apps/a/CLAUDE.md →\n// "Pokes and\n// challenges").'), [
    ["Pokes and challenges"],
  ]);
  assert.deepEqual(sections(' * see `apps/a/CLAUDE.md`,\n * "Links"'), [["Links"]]);
  assert.deepEqual(sections('[guide](CLAUDE.md) "One", "Two" and\n"Three".'), [
    ["One", "Two", "Three"],
  ]);
  assert.deepEqual(sections("`CLAUDE.md` → Theme"), [[]]);
  assert.deepEqual(sections("See `CLAUDE.md`, or ask. (CLAUDE.md) says so."), []);
});

test("a reference to a missing guide section fails", () => {
  const files = (comment) => ({
    "CLAUDE.md": "[a](apps/a/CLAUDE.md)\n# Index\n",
    "apps/a/CLAUDE.md": "# Setup for `web`, and iOS\n```\n# Fenced\n```\n",
    "apps/a/src/file.ts": comment,
  });
  assert.deepEqual(errorsIn(files('// apps/a/CLAUDE.md → "Setup for web"\n')), []);
  assert.deepEqual(errorsIn(files('// root CLAUDE.md → "Index"\n')), []);
  assert.deepEqual(errorsIn(files('// root CLAUDE.md → "Setup"\n')), [
    'apps/a/src/file.ts names "Setup" in root CLAUDE.md, which has no such heading. Match the heading or drop the reference.',
  ]);
  assert.deepEqual(errorsIn(files('// apps/a/CLAUDE.md → "Fenced"\n')), [
    'apps/a/src/file.ts names "Fenced" in apps/a/CLAUDE.md, which has no such heading. Match the heading or drop the reference.',
  ]);
  assert.deepEqual(errorsIn(files('// apps/b/CLAUDE.md → "Setup"\n')), [
    'apps/a/src/file.ts names "Setup" in apps/b/CLAUDE.md, which has no such heading. Match the heading or drop the reference.',
  ]);
  assert.deepEqual(errorsIn(files("// root CLAUDE.md → Index\n")), [
    "apps/a/src/file.ts names an unquoted section of CLAUDE.md. Put the heading in quotes.",
  ]);
});

test("the repository guide index passes and links every area guide", () => {
  const { guides, errors } = checkGuides(repoRoot);
  assert.deepEqual(errors, []);
  assert.deepEqual(guides.slice(1).sort(), findAreaGuides(repoRoot));
  for (const area of ["apps/workshop/CLAUDE.md", "apps/highscore/CLAUDE.md"]) {
    assert.ok(guides.includes(area), `${area} is linked from CLAUDE.md`);
  }
});

test("the CLI checks the guide index without dependencies", () => {
  const result = spawnSync(process.execPath, ["scripts/check-guide.mjs"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: { PATH: "", NODE_PATH: "" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Checked local links and anchors in \d+ agent guides/);
});

test("app input must name exactly one known app", () => {
  assert.equal(parseApp(["highscore"]), "highscore");
  assert.throws(() => parseApp([]), /Name the app/);
  assert.throws(() => parseApp(["workshop", "highscore"]), /Ambiguous app/);
  assert.throws(() => parseApp(["HighScore"]), /Unknown app/);
  assert.throws(() => parseApp(["apps/highscore"]), /Unknown app/);
  for (const [args, message] of [
    [[], /Name the app/],
    [["workshop", "highscore"], /Ambiguous app/],
    [["all"], /Unknown app "all"/],
  ]) {
    const result = runWrapper(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, message);
    assert.match(result.stderr, /Usage: node scripts\/design-context\.mjs <workshop\|highscore>/);
  }
});

test("a missing brief stops the wrapper before the loader can rename files", () => {
  const root = fixture({
    "PRODUCT.md": "# Product\n",
    "DESIGN.md": "# Design\n",
    "apps/highscore/DESIGN.md": "# HighScore\n",
    "apps/highscore/.impeccable.md": "# Legacy\n",
    "scripts/design-context.mjs": readFileSync(WRAPPER, "utf8"),
  });
  try {
    const result = spawnSync(process.execPath, ["scripts/design-context.mjs", "highscore"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /highscore is missing .*apps\/highscore\/PRODUCT\.md/);
    assert.deepEqual(readdirSync(join(root, "apps", "highscore")).sort(), [
      ".impeccable.md",
      "DESIGN.md",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("each app loads its own product and design from any directory and skill path", () => {
  const expected = {
    workshop: { product: /Friends and couples using Workshop\.dev/, design: /^# /m },
    highscore: { product: /Compete in daily games/, design: /# HighScore visual design brief/ },
  };
  const before = snapshot();
  for (const app of APPS) {
    const contextDir = contextDirFor(app);
    for (const cwd of [repoRoot, APP_CONTEXT.highscore, join(repoRoot, "apps", "workshop")]) {
      const result = runWrapper([app], cwd);
      assert.equal(result.status, 0, result.stderr);
      const context = JSON.parse(result.stdout);
      assert.equal(context.app, app);
      assert.equal(context.contextDir, contextDir);
      assert.equal(context.productPath, relative(repoRoot, join(contextDir, "PRODUCT.md")));
      assert.match(context.product, expected[app].product);
      assert.match(context.design, expected[app].design);
      assert.equal(context.migrated, false);
    }
    const [agents, claude] = SKILL_DIRS.map((skillDir) => loadDesignContext(app, { skillDir }));
    assert.deepEqual(claude, agents);
    assert.ok(!PLACEHOLDER.test(agents.product), `${app} PRODUCT.md has no placeholders`);
    assert.ok(agents.product.length > 200);
  }
  const workshop = loadDesignContext("workshop");
  const highscore = loadDesignContext("highscore");
  assert.notEqual(workshop.product, highscore.product);
  assert.notEqual(workshop.design, highscore.design);
  assert.deepEqual(snapshot(), before, "loading context mutates no files");
});

test("each app guide advertises a runnable command for its own app", () => {
  for (const app of APPS) {
    const guide = readFileSync(join(repoRoot, "apps", app, "CLAUDE.md"), "utf8");
    const commands = [...guide.matchAll(/`(node scripts\/design-context\.mjs[^`]*)`/g)].map(
      (m) => m[1],
    );
    assert.deepEqual(commands, [`node scripts/design-context.mjs ${app}`]);
    const root = readFileSync(join(repoRoot, "CLAUDE.md"), "utf8");
    assert.ok(root.includes(`\`${commands[0]}\``), `CLAUDE.md lists ${commands[0]}`);
    assert.ok(!PLACEHOLDER.test(commands[0]), `${commands[0]} has no placeholders`);
    const [cmd, ...args] = commands[0].split(" ");
    assert.equal(cmd, "node");
    const result = spawnSync(process.execPath, args, { cwd: repoRoot, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).app, app);
  }
});

// The vendored SKILL.md still advertises `node {{scripts_path}}/load-context.mjs`.
// Keep the wrapper until upstream resolves these markers; this test says when.
test("vendored impeccable skill still ships unresolved template markers", () => {
  for (const skillDir of SKILL_DIRS) {
    const skill = readFileSync(join(skillDir, "SKILL.md"), "utf8");
    assert.match(skill, /node \{\{scripts_path\}\}\/load-context\.mjs/);
    assert.match(skill, /\{\{command_prefix\}\}impeccable teach/);
    assert.match(skill, /IMPECCABLE_CONTEXT_DIR/);
    const loader = readFileSync(join(skillDir, "scripts", "load-context.mjs"), "utf8");
    assert.match(loader, /process\.env\.IMPECCABLE_CONTEXT_DIR/);
  }
  const lock = JSON.parse(readFileSync(join(repoRoot, "skills-lock.json"), "utf8"));
  assert.equal(lock.skills.impeccable.source, "pbakaus/impeccable");
});
