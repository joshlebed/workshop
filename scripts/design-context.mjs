// Repo-owned entry point for impeccable's design context. The vendored loader
// guesses the context directory from cwd, which picks Workshop's brief for any
// run from the repo root. This wrapper takes the app explicitly and pins an
// absolute IMPECCABLE_CONTEXT_DIR so the answer never depends on cwd.
//
//   node scripts/design-context.mjs workshop
//   node scripts/design-context.mjs highscore
//
// Prints the loader's JSON with an `app` field. Node built-ins only.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Context directory per app. Each holds an exact-case PRODUCT.md and DESIGN.md. */
export const APP_CONTEXT = {
  workshop: repoRoot,
  highscore: join(repoRoot, "apps", "highscore"),
};

/** Both skill paths agents see; `.claude/skills/impeccable` links to the vendored copy. */
export const SKILL_DIRS = [
  join(repoRoot, ".agents", "skills", "impeccable"),
  join(repoRoot, ".claude", "skills", "impeccable"),
];

const usage = `Usage: node scripts/design-context.mjs <${Object.keys(APP_CONTEXT).join("|")}>`;

/** Parse argv into one app name, or throw a message that names the valid choices. */
export function parseApp(args) {
  const apps = args.filter((arg) => !arg.startsWith("-"));
  if (apps.length === 0) throw new Error(`Name the app whose design context to load.\n${usage}`);
  if (apps.length > 1) {
    throw new Error(`Ambiguous app: got ${apps.join(", ")}. Name exactly one.\n${usage}`);
  }
  const [app] = apps;
  if (!Object.hasOwn(APP_CONTEXT, app)) throw new Error(`Unknown app "${app}".\n${usage}`);
  return app;
}

/** The absolute context directory for an app, after checking both briefs exist. */
export function contextDirFor(app) {
  const dir = APP_CONTEXT[app];
  // Exact-case files keep the vendored loader off its legacy `.impeccable.md`
  // rename, so loading context never mutates the checkout.
  for (const name of ["PRODUCT.md", "DESIGN.md"]) {
    if (!existsSync(join(dir, name))) {
      throw new Error(`${app} is missing ${join(dir, name)}. Restore it before design work.`);
    }
  }
  return dir;
}

export function loadDesignContext(app, { skillDir = SKILL_DIRS[0] } = {}) {
  const contextDir = contextDirFor(app);
  const loader = join(skillDir, "scripts", "load-context.mjs");
  const result = spawnSync(process.execPath, [loader], {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, IMPECCABLE_CONTEXT_DIR: contextDir },
  });
  if (result.status !== 0) {
    throw new Error(`load-context.mjs failed (${result.status}): ${result.stderr.trim()}`);
  }
  return { app, ...JSON.parse(result.stdout) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const context = loadDesignContext(parseApp(process.argv.slice(2)));
    console.log(JSON.stringify(context, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
