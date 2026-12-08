import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AASA,
  STAY_ON_WEB_PARAM,
  WEB_ONLY_PATHS,
} from "../../functions/.well-known/apple-app-site-association.js";
import { PUBLIC_ROUTES } from "./publicRoutes";
import {
  noteInboundLink,
  peekUnhandledLink,
  stashUnhandledLink,
  subscribeUnhandledLink,
  takeUnhandledLink,
  unhandledLinkWebUrl,
} from "./unhandledLink";

const APP_DIR = join(__dirname, "..", "..");

type Component = { "/"?: string; "?"?: Record<string, string>; exclude?: boolean };
const components: Component[] = AASA.applinks.details[0]?.components ?? [];

/** Apple's pattern rules for a path: `*` is any run of characters, `?` is one. */
function matches(pattern: string, path: string): boolean {
  const source = pattern
    .split("")
    .map((ch) => (ch === "*" ? ".*" : ch === "?" ? "." : ch.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${source}$`).test(path);
}

/** What iOS does with a link: the first matching component decides. */
function opensApp(link: string): boolean {
  const url = new URL(link, "https://highscore.live");
  for (const component of components) {
    const pathOk = matches(component["/"] ?? "*", url.pathname);
    const queryOk = Object.keys(component["?"] ?? {}).every((key) => !!url.searchParams.get(key));
    if (pathOk && queryOk) return !component.exclude;
  }
  return false;
}

describe("HighScore universal links", () => {
  it("ends with the catch-all, after every exclusion", () => {
    expect(components.at(-1)).toEqual({ "/": "/*" });
    expect(components.slice(0, -1).every((component) => component.exclude === true)).toBe(true);
  });

  it("opens the app for link paths, old and not yet invented", () => {
    for (const link of [
      "/",
      "/c/PKGKyKuU",
      "/g/abc",
      "/friends/accept/abc",
      "/games/123",
      "/some/new/thing?x=1",
    ]) {
      expect(opensApp(link), link).toBe(true);
    }
  });

  it("keeps the App Store pages in the browser, with or without a trailing slash", () => {
    for (const route of PUBLIC_ROUTES) {
      expect(opensApp(route), route).toBe(false);
      expect(opensApp(`${route}/`), route).toBe(false);
    }
  });

  it("keeps everything that is not a page in the browser", () => {
    for (const link of [
      "/api/v1/games",
      "/og/c/abc.png",
      "/og/default.png",
      "/.well-known/apple-app-site-association",
      "/_expo/static/js/web/entry-abc.js",
      "/assets/node_modules/x.ttf",
      "/favicon.ico",
      "/share-test.html",
    ]) {
      expect(opensApp(link), link).toBe(false);
    }
  });

  it("excludes every Pages Function directory and every file in public/", () => {
    const functionDirs = readdirSync(join(APP_DIR, "functions"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
      .map((entry) => entry.name)
      // These three serve the link pages themselves: they must open the app.
      .filter((name) => !["c", "g", "friends"].includes(name));
    for (const dir of functionDirs) expect(opensApp(`/${dir}/x`), dir).toBe(false);
    for (const entry of readdirSync(join(APP_DIR, "public"), { withFileTypes: true })) {
      if (entry.name === "index.html") continue;
      const link = entry.isDirectory() ? `/${entry.name}/x` : `/${entry.name}`;
      expect(opensApp(link), link).toBe(false);
    }
  });

  it("lets any link stay in the browser with the escape parameter", () => {
    expect(opensApp(`/c/abc?${STAY_ON_WEB_PARAM}=1`)).toBe(false);
    expect(opensApp("/c/abc?other=1")).toBe(true);
  });

  it("lists each web-only path once", () => {
    expect(new Set(WEB_ONLY_PATHS).size).toBe(WEB_ONLY_PATHS.length);
  });
});

describe("unhandled link stash", () => {
  beforeEach(() => {
    noteInboundLink(null);
    takeUnhandledLink();
  });

  it("builds the website address for a path", () => {
    expect(unhandledLinkWebUrl("/new/thing")).toBe("https://highscore.live/new/thing");
    expect(unhandledLinkWebUrl("new/thing")).toBe("https://highscore.live/new/thing");
  });

  it("keeps the query of the link the app was opened with, for that path only", () => {
    noteInboundLink("https://highscore.live/new/thing?x=1&y=2");
    expect(unhandledLinkWebUrl("/new/thing")).toBe("https://highscore.live/new/thing?x=1&y=2");
    expect(unhandledLinkWebUrl("/other")).toBe("https://highscore.live/other");
    noteInboundLink("highscore:///new/thing?x=1");
    expect(unhandledLinkWebUrl("/new/thing")).toBe("https://highscore.live/new/thing?x=1");
  });

  it("never points at another host", () => {
    noteInboundLink("https://evil.example/new/thing?x=1");
    expect(unhandledLinkWebUrl("/new/thing").startsWith("https://highscore.live/")).toBe(true);
    expect(unhandledLinkWebUrl("//evil.example/x").startsWith("https://highscore.live/")).toBe(
      true,
    );
  });

  it("hands the link out once and tells subscribers", () => {
    let calls = 0;
    const unsubscribe = subscribeUnhandledLink(() => {
      calls += 1;
    });
    stashUnhandledLink("/new/thing");
    expect(calls).toBe(1);
    expect(peekUnhandledLink()).toBe("https://highscore.live/new/thing");
    expect(takeUnhandledLink()).toBe("https://highscore.live/new/thing");
    expect(takeUnhandledLink()).toBeNull();
    unsubscribe();
  });
});
