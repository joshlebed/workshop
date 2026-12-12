import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Every route the root Stack can push must be declared in app/_layout.tsx, or
// it renders with the Stack's defaults instead of its siblings' options (the
// pokes v2 inbox shipped undeclared). A screen that deliberately keeps the
// defaults is still listed there, with no options.
const APP_DIR = join(__dirname, "..", "..", "app");

function routeNames(dir: string): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      // A group (e.g. "(tabs)") has its own layout and is declared by name.
      if (entry.startsWith("(")) {
        names.push(entry);
        continue;
      }
      names.push(...routeNames(path));
      continue;
    }
    if (!entry.endsWith(".tsx") || entry.startsWith("_") || entry.startsWith("+")) continue;
    names.push(relative(APP_DIR, path).replace(/\.tsx$/, ""));
  }
  return names;
}

describe("root Stack", () => {
  const layout = readFileSync(join(APP_DIR, "_layout.tsx"), "utf8");
  const declared = new Set(
    [...layout.matchAll(/<Stack\.Screen\s+name="([^"]+)"/g)].map((m) => m[1]),
  );

  it("declares every route file", () => {
    const missing = routeNames(APP_DIR).filter((name) => !declared.has(name));
    expect(missing).toEqual([]);
  });

  it("slides the inbox in like the other screens the home header opens", () => {
    expect(layout).toMatch(
      /<Stack\.Screen name="inbox" options=\{\{ animation: "slide_from_right" \}\} \/>/,
    );
    expect(layout).toMatch(
      /<Stack\.Screen name="profile" options=\{\{ animation: "slide_from_right" \}\} \/>/,
    );
  });
});
