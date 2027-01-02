// Runs before dependency installation, including in tarball checkouts without .git.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { annotate } from "./review-changes.mjs";

// Both apps depend on the root toolchain and the shared Metro action.
const metroInputs =
  /^(packages\/|patches\/|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|package\.json$|\.(npmrc|nvmrc|mise\.toml)$|\.github\/(actions\/(metro-ios|setup-pnpm)\/|workflows\/seed-metro\.yml$))/;
const filters = {
  code: /^(?!.*\.md$|docs\/|\.prettierrc\.json$|\.prettierignore$)/,
  mobile: /^apps\/workshop\//,
  highscore_mobile: /^apps\/highscore\//,
  smoke:
    /^(apps\/|packages\/|tests\/|playwright.*\.ts$|scripts\/smoke\.mjs$|pnpm-lock\.yaml$|package\.json$|\.github\/(workflows\/ci\.yml$|actions\/(browser-smoke|setup-pnpm)\/))/,
  migrations: /^(apps\/backend\/drizzle\/|apps\/backend\/src\/db\/|pnpm-lock\.yaml$)/,
  infra: /^infra\//,
  workflows: /^\.github\//,
};

export function classify(files, expected) {
  // Include both sides of renames. Never skip a check on a partial listing.
  const incomplete = !files.length || files.length !== expected;
  const paths = files.flatMap(({ filename, previous_filename }) =>
    previous_filename ? [filename, previous_filename] : [filename],
  );
  const sharedMetroChanged = paths.some((path) => metroInputs.test(path));
  return Object.fromEntries(
    Object.entries(filters).map(([name, pattern]) => [
      name,
      incomplete ||
        (sharedMetroChanged && (name === "mobile" || name === "highscore_mobile")) ||
        paths.some((path) => pattern.test(path)),
    ]),
  );
}

async function main() {
  const { EVENT, REPO, PR, EXPECTED, GH_TOKEN, GITHUB_OUTPUT } = process.env;
  const files = [];
  const expected = Number(EXPECTED);
  if (EVENT === "pull_request" && expected <= 500) {
    for (let page = 1; page <= Math.ceil(expected / 100); page++) {
      const response = await fetch(
        `https://api.github.com/repos/${REPO}/pulls/${PR}/files?per_page=100&page=${page}`,
        { headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: "application/vnd.github+json" } },
      );
      if (!response.ok) throw new Error(`Listing PR files failed (HTTP ${response.status})`);
      files.push(...(await response.json()));
    }
  }
  if (process.env.GITHUB_JOB === "lint") annotate(files);
  const result = classify(files, expected);
  for (const [name, changed] of Object.entries(result)) {
    console.log(`${name}=${changed}`);
    appendFileSync(GITHUB_OUTPUT, `${name}=${changed}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
