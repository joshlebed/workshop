// Advisory only. The PR API omits some large patches, so build-blocking
// architecture rules always inspect the checked-out source independently.
import { execFileSync } from "node:child_process";

const rules = [
  [
    /\/[/*]\s*(biome-ignore|oxlint-disable)/,
    "Check the reason for the suppression. For account state, see useAccountDrafts in FeedbackProvider.tsx.",
  ],
  [
    /\bas\s+unknown\s+as\b/,
    "Check the double assertion. Narrow unknown values with a schema, as in packages/shared/src/auth.ts.",
  ],
  [
    /@workshop\/shared\/og\b|(?:\bimport\b.*|^\+\s*)(pickSuggestedScoreTarget|flattenListItems|specForItem)\b/,
    "Retired helper. Use functions/_lib/og.ts for Pages or pickSuggestedGameTarget for score sharing.",
  ],
];

/** Rules whose total goes up in a patch to lint-baseline.json. */
function raisedBaselines(patch) {
  const sums = new Map();
  for (const [, sign, rule, count] of patch.matchAll(/^([+-])\s*"(\S+) [^"]+": (\d+)/gm)) {
    sums.set(rule, (sums.get(rule) ?? 0) + (sign === "+" ? 1 : -1) * Number(count));
  }
  return [...sums].filter(([, sum]) => sum > 0);
}

export function findings(files) {
  const results = [];
  for (const { filename, patch } of files) {
    if (filename === "lint-baseline.json" && patch) {
      for (const [rule, sum] of raisedBaselines(patch)) {
        results.push({
          filename,
          line: 1,
          message: `This PR raises the lint baseline for ${rule} by ${sum}. Only an oxlint upgrade should.`,
        });
      }
    }
    if (
      filename === "scripts/check-architecture.test.mjs" ||
      !patch ||
      !/\.[cm]?[jt]sx?$/.test(filename)
    )
      continue;
    let line = 0;
    for (const entry of patch.split("\n")) {
      const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(entry);
      if (header) line = Number(header[1]);
      else if (entry.startsWith(" ")) line++;
      else if (entry.startsWith("+")) {
        for (const [pattern, message] of rules) {
          if (pattern.test(entry)) results.push({ filename, line, message });
        }
        line++;
      }
    }
  }
  return results;
}

export function annotate(files) {
  for (const { filename, line, message } of findings(files)) {
    // No patch contents in public logs. Escape Actions command properties.
    const safe = filename.replace(/[%\r\n:,]/g, (c) => encodeURIComponent(c));
    console.log(`::notice file=${safe},line=${line}::${message}`);
  }
}

// Periodic manual review using the same rules and PR patches as CI.
if (process.argv[2] === "--recent") {
  const gh = (...args) =>
    JSON.parse(execFileSync("gh", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));
  const prs = gh(
    "pr",
    "list",
    "--state",
    "merged",
    "--search",
    "sort:updated-desc",
    "--limit",
    "100",
    "--json",
    "number,mergedAt",
  )
    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
    .slice(0, 20);
  for (const { number } of prs) {
    const files = gh(
      "api",
      "--paginate",
      "--slurp",
      `repos/{owner}/{repo}/pulls/${number}/files?per_page=100`,
    ).flat();
    for (const issue of findings(files)) {
      console.log(`#${number} ${JSON.stringify(issue.filename)}:${issue.line} ${issue.message}`);
    }
  }
  console.log(`Reviewed patches for ${prs.length} merged PRs.`);
}
