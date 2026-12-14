// Test harness for the repo-root Cloudflare Pages Functions (`functions/`).
//
// Node has no `HTMLRewriter`, so `installHtmlRewriter()` stubs a small one
// that understands exactly the selectors the routes use (`head`, `title`,
// `meta[property="…"]`, `meta[name="…"]`) over the real
// `apps/workshop/public/index.html`. That is enough to assert the property the
// routes exist for: one tag per Open Graph property, carrying the per-route
// value.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import type { PagesEnv } from "../../functions/_lib/og.js";

export const INDEX_HTML = readFileSync(
  fileURLToPath(new URL("../../apps/workshop/public/index.html", import.meta.url)),
  "utf8",
);

export const API_URL = "https://api.example.test";

type Handler = { element(el: HTMLRewriterElement): void };

/** What the real HTMLRewriter does to `append` / `setInnerContent` text without `{ html: true }`. */
function asText(content: string, options?: { html?: boolean }): string {
  if (options?.html) return content;
  return content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function applySelector(html: string, selector: string, handler: Handler): string {
  const meta = /^meta\[(property|name)="([^"]+)"\]$/.exec(selector);
  if (meta) {
    const [, attr, value] = meta;
    const re = new RegExp(`[ \\t]*<meta ${attr}="${escapeRegExp(value ?? "")}"[^>]*>\\n?`, "g");
    return html.replace(re, (tag) => {
      let out = tag;
      handler.element({
        append: (content, options) => {
          out = `${tag}${asText(content, options)}`;
        },
        remove: () => {
          out = "";
        },
        setInnerContent: () => {
          throw new Error("setInnerContent on a void <meta> element");
        },
      });
      return out;
    });
  }
  if (selector === "title") {
    return html.replace(/<title>([\s\S]*?)<\/title>/, (_tag, inner: string) => {
      let content = inner;
      handler.element({
        append: (more, options) => {
          content += asText(more, options);
        },
        remove: () => {
          content = "";
        },
        setInnerContent: (next, options) => {
          content = asText(next, options);
        },
      });
      return `<title>${content}</title>`;
    });
  }
  if (selector === "head") {
    return html.replace(/<\/head>/, () => {
      let appended = "";
      handler.element({
        append: (content, options) => {
          appended += asText(content, options);
        },
        remove: () => {
          throw new Error("remove() on <head> is not something a route should do");
        },
        setInnerContent: () => {
          throw new Error("setInnerContent() on <head> is not something a route should do");
        },
      });
      return `${appended}</head>`;
    });
  }
  throw new Error(`fake HTMLRewriter does not understand selector: ${selector}`);
}

class FakeHTMLRewriter {
  private readonly handlers: Array<[string, Handler]> = [];

  on(selector: string, handler: Handler): this {
    this.handlers.push([selector, handler]);
    return this;
  }

  transform(response: Response): Response {
    const handlers = this.handlers;
    const body = response
      .text()
      .then((html) =>
        handlers.reduce((acc, [selector, handler]) => applySelector(acc, selector, handler), html),
      );
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode(await body));
        controller.close();
      },
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  }
}

export function installHtmlRewriter(): void {
  vi.stubGlobal("HTMLRewriter", FakeHTMLRewriter);
}

/** `ASSETS` binding serving the real SPA shell (or a chosen failure status). */
export function assetsServing(status = 200): PagesEnv["ASSETS"] & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fetch: async (request) => {
      calls.push(typeof request === "string" ? request : request.url);
      return new Response(status === 200 ? INDEX_HTML : "missing", {
        status,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  };
}

/** A `next()` that returns a recognisable pass-through response. */
export function passThrough(html = "<!doctype html><title>spa</title>") {
  return vi.fn(
    async () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }),
  );
}

/** Every `content` value for one meta property/name in an HTML document. */
export function metaValues(html: string, key: string): string[] {
  const re = new RegExp(
    `<meta (?:property|name)="${escapeRegExp(key)}" content="([^"]*)"\\s*/?>`,
    "g",
  );
  return [...html.matchAll(re)].map((m) => m[1] ?? "");
}

export function titleOf(html: string): string | undefined {
  return /<title>([\s\S]*?)<\/title>/.exec(html)?.[1];
}

/** Stub `fetch` with one canned answer per call (or a thrown error). */
export function stubFetch(...answers: Array<Response | Error>) {
  const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    const next = answers.shift();
    if (!next) throw new Error("unexpected fetch");
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
