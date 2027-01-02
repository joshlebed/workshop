// Checks the agent guide index: AGENTS.md links to CLAUDE.md, every area
// guide is linked from the root, local links and heading anchors resolve, no
// guide is over its word limit, and every section of a guide that code
// or docs name by its heading exists.
// The CI tarball has no .git or node_modules on docs-only PRs, so this uses
// Node built-ins only.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const GUIDE = "CLAUDE.md";
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage"]);

/**
 * Words each guide may hold. An agent reads the whole guide before it starts,
 * so cut or move a rule to a check rather than raise a limit.
 */
const WORD_LIMITS = {
  "CLAUDE.md": 1_400,
  "apps/backend/CLAUDE.md": 3_300,
  "apps/highscore/CLAUDE.md": 3_500,
  "apps/workshop/CLAUDE.md": 1_800,
};
const DEFAULT_WORD_LIMIT = 1_500;

/** GitHub's heading anchor: lowercase, punctuation dropped, each space a hyphen. */
export function slug(heading) {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** Anchors for every heading outside fenced code, with GitHub's -1, -2 suffixes. */
export function anchors(markdown) {
  const seen = new Map();
  const result = new Set();
  let fence = null;
  for (const line of markdown.split("\n")) {
    const marker = line.match(/^\s*(```|~~~)/)?.[1];
    if (marker) {
      fence = fence === marker ? null : (fence ?? marker);
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/)?.[1];
    if (heading === undefined) continue;
    const base = slug(heading);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    result.add(count ? `${base}-${count}` : base);
  }
  return result;
}

/** Area guides (`<dir>/CLAUDE.md`) up to three levels below the root. */
export function findAreaGuides(root, dir = root, depth = 0) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const child = join(dir, entry.name);
    if (existsSync(join(child, GUIDE))) found.push(relative(root, join(child, GUIDE)));
    if (depth < 2) found.push(...findAreaGuides(root, child, depth + 1));
  }
  return found.map((file) => file.replaceAll("\\", "/")).sort();
}

/** Heading text outside fenced code, without backticks. */
function headings(markdown) {
  return markdown
    .replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, "")
    .split("\n")
    .flatMap((line) => line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/)?.[1] ?? [])
    .map((heading) => heading.replaceAll("`", ""));
}

// A reference may wrap, so allow one line break with its comment marker.
const GAP = String.raw`[ \t]*(?:\r?\n[ \t]*(?:\/\/|\*|#|>)?[ \t]*)?`;
const QUOTED = `"[^"]+"`;
const REFERENCE = new RegExp(
  String.raw`(root${GAP})?((?:[\w.-]+\/)*CLAUDE\.md)\b\x60?` +
    // An arrow, a comma or the end of a link, then one or more quoted headings.
    String.raw`(?:${GAP}(→)${GAP}|,${GAP}|\)${GAP})` +
    `(${QUOTED}(?:(?:,|${GAP}and|,${GAP}and)?${GAP}${QUOTED})*)?`,
  "g",
);

/** References from `source` to a guide section: `{ root, guide, sections }`. */
export function sectionReferences(source) {
  const found = [];
  for (const [, root, guide, arrow, quoted] of source.matchAll(REFERENCE)) {
    if (!quoted && !arrow) continue;
    const sections = [...(quoted ?? "").matchAll(/"([^"]+)"/g)].map(([, text]) =>
      text.replace(/\s*\r?\n\s*(?:\/\/|\*|#|>)?\s*/g, " ").replaceAll("`", ""),
    );
    found.push({ root: Boolean(root), guide, sections });
  }
  return found;
}

const REFERENCE_FILE = /\.(?:[cm]?[jt]sx?|md|ya?ml|tf|sh|jsonc?|sql|css)$/;

function* referenceFiles(root, dir = root) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".github") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* referenceFiles(root, path);
    } else if (entry.isFile() && REFERENCE_FILE.test(entry.name)) {
      yield path;
    }
  }
}

/** Sections named in code and docs that no guide has. */
function referenceErrors(root) {
  const errors = [];
  for (const path of referenceFiles(root)) {
    const file = relative(root, path).replaceAll("\\", "/");
    // The fixtures there are broken on purpose.
    if (file === "scripts/check-guide.test.mjs") continue;
    for (const { root: atRoot, guide, sections } of sectionReferences(readFileSync(path, "utf8"))) {
      // A bare `CLAUDE.md` means the one beside the file, or the root guide.
      const candidates = (
        atRoot || guide.includes("/")
          ? [join(root, guide), ...(atRoot ? [] : [resolve(dirname(path), guide)])]
          : [join(dirname(path), guide), join(root, guide)]
      ).filter((candidate) => existsSync(candidate));
      if (sections.length === 0) {
        errors.push(`${file} names an unquoted section of ${guide}. Put the heading in quotes.`);
      }
      for (const section of sections) {
        const known = candidates.some((candidate) =>
          headings(readFileSync(candidate, "utf8")).some((heading) => heading.startsWith(section)),
        );
        if (!known) {
          errors.push(
            `${file} names "${section}" in ${atRoot ? "root " : ""}${guide}, which has no such heading. Match the heading or drop the reference.`,
          );
        }
      }
    }
  }
  return errors;
}

function localLinks(source) {
  const links = [];
  let fence = null;
  for (const line of source.split("\n")) {
    const marker = line.match(/^\s*(```|~~~)/)?.[1];
    if (marker) fence = fence === marker ? null : (fence ?? marker);
    if (fence || marker) continue;
    for (const [, target, anchor] of line.matchAll(/\]\(<?([^\s)#>]*)(?:#([^\s)>]*))?>?\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      links.push({ target, anchor: anchor ? decodeURIComponent(anchor) : null });
    }
  }
  return links;
}

/** Checked guides and every problem with the guide index under `root`. */
export function checkGuides(root = process.cwd()) {
  const errors = [];
  const at = (file) => resolve(root, file);
  if (!existsSync(at(GUIDE))) {
    return { guides: [], errors: [`Missing ${GUIDE}. Run check-guide from the repository root.`] };
  }
  if (!existsSync(at("AGENTS.md")) || realpathSync(at("AGENTS.md")) !== realpathSync(at(GUIDE))) {
    errors.push("Keep AGENTS.md linked to CLAUDE.md so the guides cannot drift.");
  }
  const index = readFileSync(at(GUIDE), "utf8");
  const linked = localLinks(index)
    .map(({ target }) => target.replace(/^\.\//, ""))
    .filter((target) => target.endsWith(`/${GUIDE}`));
  const guides = [GUIDE];
  for (const target of new Set(linked)) {
    if (existsSync(at(target))) guides.push(target);
    else
      errors.push(`${GUIDE} links to missing area guide ${target}. Restore it or drop the link.`);
  }
  for (const guide of findAreaGuides(root)) {
    if (!linked.includes(guide)) {
      errors.push(`${guide} is not linked from ${GUIDE}. Add it to "Where changes belong".`);
    }
  }
  const anchorCache = new Map();
  for (const file of guides) {
    const source = readFileSync(at(file), "utf8");
    const words = source.split(/\s+/).filter(Boolean).length;
    const limit = WORD_LIMITS[file] ?? DEFAULT_WORD_LIMIT;
    if (words > limit) {
      errors.push(
        `${file} has ${words} words and its limit is ${limit}. Cut what the code shows or turn a rule into a check.`,
      );
    }
    for (const { target, anchor } of localLinks(source)) {
      const path = target ? resolve(dirname(at(file)), target) : at(file);
      if (target && !existsSync(path)) {
        if (file === GUIDE && linked.includes(target.replace(/^\.\//, ""))) continue;
        errors.push(
          `${file} links to missing ${target}. Update the link or remove obsolete guidance.`,
        );
        continue;
      }
      if (!anchor || !path.endsWith(".md") || statSync(path).isDirectory()) continue;
      if (!anchorCache.has(path)) anchorCache.set(path, anchors(readFileSync(path, "utf8")));
      if (!anchorCache.get(path).has(anchor.toLowerCase())) {
        errors.push(
          `${file} links to missing heading ${target}#${anchor}. Match the heading text.`,
        );
      }
    }
  }
  errors.push(...referenceErrors(root));
  if (index.trim().split("\n").length > 150) {
    console.warn("Root guide exceeds 150 lines. Consider moving details into the owning runbook.");
  }
  return { guides, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { guides, errors } = checkGuides();
  for (const error of errors) console.error(error);
  if (errors.length) process.exitCode = 1;
  else
    console.log(
      `Checked local links and anchors in ${guides.length} agent guides, their length and references to their sections.`,
    );
}
