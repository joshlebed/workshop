// The CI tarball has no .git or node_modules on docs-only PRs.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";

if (realpathSync("AGENTS.md") !== realpathSync("CLAUDE.md")) {
  throw new Error("Keep AGENTS.md linked to CLAUDE.md so the guides cannot drift.");
}
const root = readFileSync("CLAUDE.md", "utf8");
const files = [
  "CLAUDE.md",
  ...Array.from(root.matchAll(/\]\(([^)]+\/CLAUDE\.md)\)/g), (m) => m[1]),
];
for (const file of files) {
  const source = readFileSync(file, "utf8");
  for (const [, target] of source.matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)) {
    if (/^[a-z]+:/i.test(target)) continue;
    if (!existsSync(resolve(dirname(file), target)))
      throw new Error(
        `${file} links to missing ${target}. Update the link or remove obsolete guidance.`,
      );
  }
}
if (root.trim().split("\n").length > 150) {
  console.warn("Root guide exceeds 150 lines. Consider moving details into the owning runbook.");
}
console.log(`Checked local links in ${files.length} agent guides.`);
