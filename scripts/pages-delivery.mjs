#!/usr/bin/env node
// Proves what each Cloudflare Pages project actually serves, separately from
// "CI finished" and "Cloudflare said the build succeeded". Read-only: it calls
// the GitHub API with the job's own token and makes GET requests to public
// Pages URLs. No Cloudflare or Expo credentials.
//
//   node scripts/pages-delivery.mjs verify --sha <sha> [--out delivery.json] [--timeout 600]
//     Waits for each expected project's Cloudflare check run, then requires its
//     production domain to serve the same build marker as a deployment of this
//     commit or of a newer commit on main that contains it. A newer commit only
//     counts when its own build of that project succeeded and is live. A failed
//     build of this commit is never excused.
//   node scripts/pages-delivery.mjs summarize --in delivery.json [--out summary.json]
//     Adds the OG/AASA step outcomes and the OTA platforms and runtimes published
//     for the same commit, then writes the job summary.
//   node scripts/pages-delivery.mjs replay [--limit 40] [--out replay.json] [--from replay.json]
//     Replays the last verification runs against the path
//     classifier and checks every skip against the deployed build markers.
//
// Build marker: sha256 of the root HTML (it names the hashed Expo entry bundle)
// and of the AASA response (served by Pages Functions), fetched with no-store
// and a cache-busting query. Each Cloudflare deployment keeps its own preview
// host, so production is compared with the deployment generated from a
// specific commit. When a commit's marker equals its predecessor's, the change
// was not observable at those URLs and the result says "equivalent".
//
// WATCH_PATHS is the source for Cloudflare's project settings. Roll back by
// restoring broad paths in Cloudflare before switching WATCH_MODE to broad.
//
// Output is allow-listed: commit SHAs, timestamps, check conclusions, preview
// hosts, hashes and validated OTA runtime/platform strings. Raw logs, check-run
// text and response bodies are never printed or stored.
// Tests: node --test scripts/pages-delivery.test.mjs

import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PROJECTS = {
  workshop: {
    domain: "workshop-a2v.pages.dev",
    previewSuffix: ".workshop-a2v.pages.dev",
    own: ["apps/workshop/", "functions/"],
  },
  highscore: {
    domain: "highscore.live",
    previewSuffix: ".highscore.pages.dev",
    own: ["apps/highscore/"],
  },
};

// "broad": Cloudflare builds every pushed commit, so both projects are expected.
// "classified": only projects the classifier marks as affected are expected.
export const WATCH_MODE = { workshop: "classified", highscore: "classified" };

// Inputs every web build reads.
const SHARED = [
  "packages/",
  "patches/",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".npmrc",
  ".nvmrc",
  ".mise.toml",
  "tsconfig.base.json",
];
// Paths neither web build reads. Anything not listed anywhere is uncertain and
// builds both projects.
const NO_BUILD = [
  "apps/backend/",
  "infra/",
  "docs/",
  "tests/",
  ".github/",
  ".agents/",
  ".claude/",
  ".amp/",
  ".niteshift/",
  ".superset/",
  ".vscode/",
  // Keep public assets and arbitrary new files in scope, including Markdown.
  "README.md",
  "AGENTS.md",
  "CLAUDE.md",
  "PRODUCT.md",
  "DESIGN.md",
  "CONTRIBUTING.md",
  "AGENT-REFLECTIONS.md",
  "apps/highscore/README.md",
  "apps/highscore/CLAUDE.md",
  "apps/highscore/PRODUCT.md",
  "apps/highscore/DESIGN.md",
  "apps/workshop/README.md",
  "apps/workshop/CLAUDE.md",
  "functions/CLAUDE.md",
  "*.test.ts",
  "*.test.tsx",
  "biome.json",
  "knip.jsonc",
  "lefthook.yml",
  "playwright.config.ts",
  "playwright.smoke.config.ts",
  "vitest.config.ts",
  ".prettierrc.json",
  ".prettierignore",
  ".gitleaksignore",
  ".editorconfig",
  ".gitignore",
  "mise.limrun.toml",
  "skills-lock.json",
];

const matches = (path, entry) =>
  entry.startsWith("*")
    ? path.endsWith(entry.slice(1))
    : entry.endsWith("/")
      ? path.startsWith(entry)
      : path === entry;

// The same lists as Cloudflare build watch paths ("*" spans directories).
const glob = (entry) => (entry.endsWith("/") ? `${entry}*` : entry);
export const WATCH_PATHS = Object.fromEntries(
  Object.keys(PROJECTS).map((name) => [
    name,
    {
      include: ["*"],
      exclude: [
        ...Object.entries(PROJECTS)
          .filter(([other]) => other !== name)
          .flatMap(([, project]) => project.own),
        ...NO_BUILD,
      ].map(glob),
    },
  ]),
);

/** Which projects a path affects, and why. */
export function classifyPath(path) {
  // Pages applies exclusions before checking any included path.
  if (NO_BUILD.some((entry) => matches(path, entry))) return { projects: [], reason: "no-build" };
  for (const [name, project] of Object.entries(PROJECTS)) {
    if (project.own.some((entry) => matches(path, entry)))
      return { projects: [name], reason: name };
  }
  const all = Object.keys(PROJECTS);
  if (SHARED.some((entry) => matches(path, entry))) return { projects: all, reason: "shared" };
  return { projects: all, reason: "uncertain" };
}

/**
 * Classifier for one push. `files` are GitHub file entries; a rename
 * counts both names. A partial or missing listing affects every project.
 */
export function classifyChange(files, { complete = true } = {}) {
  const result = Object.fromEntries(Object.keys(PROJECTS).map((name) => [name, false]));
  const reasons = new Set();
  if (!complete || !Array.isArray(files) || files.length === 0) {
    for (const name of Object.keys(result)) result[name] = true;
    return { projects: result, reasons: ["incomplete"] };
  }
  for (const file of files) {
    for (const path of [file.filename, file.previous_filename].filter(Boolean)) {
      const { projects, reason } = classifyPath(path);
      reasons.add(reason);
      for (const name of projects) result[name] = true;
    }
  }
  return { projects: result, reasons: [...reasons].sort() };
}

export function expectedProjects(classified, mode = WATCH_MODE) {
  return Object.keys(PROJECTS).filter(
    (name) => mode[name] !== "classified" || classified.projects[name],
  );
}

const FAILED = new Set(["failure", "timed_out", "action_required", "startup_failure"]);
const SETTLED = new Set(["success", ...FAILED]);

/**
 * Decides whether one project's production serves this commit.
 *   own:   this commit's check run with its deployment marker, or null.
 *   newer: commits after it on main, oldest first, each { sha, run }.
 *   live:  marker production serves now, or null when unreachable.
 * States: live, live-via-newer (terminal ok); build-failed (terminal fail);
 * pending, built-not-live (fail only at the deadline).
 */
export function decide({ own, newer = [], live, previous = null, expected = true }) {
  if (!expected) return { state: "not-expected", ok: true, terminal: true };
  if (own?.status === "completed" && FAILED.has(own.conclusion)) {
    return { state: "build-failed", ok: false, terminal: true, detail: own.conclusion };
  }
  const ownBuilt = own?.status === "completed" && own.conclusion === "success" && own.marker;
  if (live && ownBuilt && live === own.marker) {
    const equivalent = previous != null && previous === own.marker;
    return {
      state: "live",
      ok: true,
      terminal: true,
      evidence: equivalent ? "equivalent" : "exact",
    };
  }
  if (live) {
    for (const commit of [...newer].reverse()) {
      const run = commit.run;
      if (run?.status === "completed" && run.conclusion === "success" && run.marker === live) {
        return {
          state: "live-via-newer",
          ok: true,
          terminal: true,
          coveredBy: commit.sha,
          evidence: "exact",
        };
      }
    }
  }
  if (ownBuilt) {
    let detail = "production marker unavailable";
    if (live && previous != null && live === previous)
      detail = "production still serves the previous deployment";
    else if (live) detail = "production serves a different revision";
    return { state: "built-not-live", ok: false, terminal: false, detail };
  }
  if (own?.status === "completed" && own.conclusion === "success") {
    return {
      state: "pending",
      ok: false,
      terminal: false,
      detail: "deployment marker unavailable",
    };
  }
  return {
    state: "pending",
    ok: false,
    terminal: false,
    detail: own ? `check ${own.status}/${own.conclusion ?? ""}` : "no check run yet",
  };
}

// ---------------------------------------------------------------- I/O helpers

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGitHub({ token, repo, fetchImpl = fetch }) {
  const base = "https://api.github.com";
  async function request(path, { raw = false } = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!response.ok) {
      const error = new Error(`GitHub ${path.split("?")[0]} answered HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return raw ? response.text() : response.json();
  }
  const runCache = new Map();
  return {
    request,
    repo,
    /** Latest Cloudflare check run per project for a commit. Completed runs are cached. */
    async checkRuns(sha) {
      if (runCache.has(sha)) return runCache.get(sha);
      const body = await request(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`);
      const runs = {};
      for (const name of Object.keys(PROJECTS)) runs[name] = pickCheckRun(body.check_runs, name);
      const settled = Object.values(runs).every((run) => run?.status === "completed");
      if (settled) runCache.set(sha, runs);
      return runs;
    },
  };
}

export function pickCheckRun(checkRuns, project) {
  const runs = (checkRuns ?? [])
    .filter((run) => run.app?.slug === "cloudflare-workers-and-pages")
    .filter((run) => (run.details_url ?? "").includes(`/pages/view/${project}/`))
    .sort((a, b) => a.id - b.id);
  const run = runs.at(-1);
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    conclusion: run.conclusion ?? null,
    completedAt: run.completed_at ?? null,
    previewHost: previewHost(run.output?.summary, project),
  };
}

/** The deployment's own host, only when it belongs to the project's pages.dev zone. */
export function previewHost(summary, project) {
  const suffix = PROJECTS[project].previewSuffix.replaceAll(".", "\\.");
  const match = new RegExp(`https://([a-z0-9-]{4,63})${suffix}(?=[/'"<\\s]|$)`).exec(summary ?? "");
  return match ? `${match[1]}${PROJECTS[project].previewSuffix}` : null;
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** No-store build marker for a host, or null when either URL fails. */
export async function fetchMarker(host, { fetchImpl = fetch } = {}) {
  const nonce = randomUUID();
  const get = async (path) => {
    const response = await fetchImpl(`https://${host}${path}?delivery=${nonce}`, {
      cache: "no-store",
      headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    return response.text();
  };
  try {
    const [html, aasa] = await Promise.all([
      get("/"),
      get("/.well-known/apple-app-site-association"),
    ]);
    return `${sha256(html)}.${sha256(aasa)}`;
  } catch {
    return null;
  }
}

/** Commits after `sha` on main, oldest first, or null when main does not contain it. */
async function newerCommits(github, sha) {
  const body = await github.request(`/repos/${github.repo}/compare/${sha}...main?per_page=100`);
  if (body.status !== "ahead" && body.status !== "identical") return null;
  return (body.commits ?? []).map((commit) => commit.sha).slice(-20);
}

// ---------------------------------------------------------------- verify

export async function verify({
  github,
  sha,
  before,
  timeoutMs,
  pollMs = 10_000,
  log = console.log,
  markerOf = fetchMarker,
}) {
  const deadline = Date.now() + timeoutMs;
  const started = new Date().toISOString();
  const markerCache = new Map();
  const marker = async (host) => {
    if (!host) return null;
    if (!markerCache.has(host)) {
      const value = await markerOf(host);
      if (value) markerCache.set(host, value);
      return value;
    }
    return markerCache.get(host);
  };
  const commit = await github.request(`/repos/${github.repo}/commits/${sha}`);
  const parent = commit.parents?.length === 1 ? commit.parents[0].sha : null;
  // A push may contain more than its tip. Compare the entire range. Both
  // GitHub endpoints cap the first file list at 300, so don't infer skips
  // from a potentially truncated list. Pages builds both at 20+ commits.
  const created = before === "0".repeat(40);
  const range =
    before && !created && before !== parent
      ? await github.request(`/repos/${github.repo}/compare/${before}...${sha}`)
      : null;
  const listing = (range ?? commit).files ?? [];
  const classified = classifyChange(listing, {
    complete:
      !created &&
      listing.length < 300 &&
      (range ? range.status === "ahead" && range.total_commits < 20 : !!parent),
  });
  const expected = expectedProjects(classified);
  const projects = {};
  for (const name of Object.keys(PROJECTS)) {
    projects[name] = {
      expected: expected.includes(name),
      shadowAffected: classified.projects[name],
    };
    if (!projects[name].expected) {
      projects[name].result = decide({ expected: false });
      log(`${name} not affected`);
    }
  }

  for (let attempt = 1; expected.length; attempt++) {
    const newer = await newerCommits(github, sha).catch(() => []);
    const ownRuns = await github.checkRuns(sha);
    for (const name of expected) {
      const project = PROJECTS[name];
      const entry = projects[name];
      if (entry.result?.terminal) continue;
      const own = ownRuns[name]
        ? { ...ownRuns[name], marker: await marker(ownRuns[name].previewHost) }
        : null;
      const newerRuns = [];
      for (const later of newer ?? []) {
        const run = (await github.checkRuns(later))[name];
        newerRuns.push({
          sha: later,
          run: run && {
            ...run,
            marker: run.conclusion === "success" ? await marker(run.previewHost) : null,
          },
        });
      }
      let previous = null;
      if (parent && own?.marker) {
        const prior = (await github.checkRuns(parent).catch(() => ({})))[name];
        previous = prior?.conclusion === "success" ? await marker(prior.previewHost) : null;
      }
      const live = await markerOf(project.domain);
      const result = decide({ own, newer: newerRuns, live, previous });
      Object.assign(entry, {
        result,
        check: own && {
          id: own.id,
          status: own.status,
          conclusion: own.conclusion,
          completedAt: own.completedAt,
          previewHost: own.previewHost,
        },
        deploymentMarker: own?.marker ?? null,
        liveMarker: live,
        supersededBy: result.coveredBy ?? null,
        onMain: newer !== null,
      });
      if (result.terminal && !entry.liveAt)
        entry.liveAt = result.ok ? new Date().toISOString() : null;
      log(
        `attempt ${attempt}: ${name} ${result.state}${result.coveredBy ? ` via ${result.coveredBy.slice(0, 7)}` : ""}${result.detail ? ` (${result.detail})` : ""}`,
      );
    }
    const all = Object.values(projects);
    if (all.every((entry) => entry.result.terminal) || Date.now() + pollMs > deadline) break;
    await sleep(pollMs);
  }
  const ok = Object.values(projects).every((entry) => entry.result.ok);
  return {
    sha,
    parent,
    verifyStartedAt: started,
    verifyFinishedAt: new Date().toISOString(),
    watchMode: { ...WATCH_MODE },
    shadow: { reasons: classified.reasons, files: listing.length },
    projects,
    ok,
  };
}

// ---------------------------------------------------------------- summarize

const OTA_WORKFLOWS = { workshop: "deploy-mobile.yml", highscore: "deploy-mobile-highscore.yml" };
const PLATFORMS = new Set(["android", "ios", "web"]);

/** Allow-listed fields from an `eas update` log. Never returns raw lines. */
export function parseOtaLog(text) {
  const published = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const body = line.replace(/^\S+Z\s/, "");
    const stamp = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)\s/.exec(line)?.[1] ?? null;
    let match = /^Runtime version\s{2,}([0-9A-Za-z.+_-]{1,40})\s*$/.exec(body);
    if (match) {
      current = { runtime: match[1], platforms: [], at: stamp };
      published.push(current);
      continue;
    }
    match = /^Platform\s{2,}([a-z, ]{1,40})\s*$/.exec(body);
    if (match && current) {
      current.platforms = match[1].split(/,\s*/).filter((value) => PLATFORMS.has(value));
    }
  }
  return published;
}

async function otaSummary(github, sha) {
  const result = {};
  for (const [app, workflow] of Object.entries(OTA_WORKFLOWS)) {
    try {
      const { workflow_runs: runs = [] } = await github.request(
        `/repos/${github.repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=5`,
      );
      const run = runs.sort((a, b) => b.id - a.id)[0];
      if (!run) {
        result[app] = { state: "not-triggered" };
        continue;
      }
      const entry = {
        state: run.status === "completed" ? run.conclusion : run.status,
        runId: run.id,
        startedAt: run.run_started_at ?? run.created_at,
        finishedAt: run.status === "completed" ? run.updated_at : null,
        published: [],
      };
      if (run.status === "completed") {
        const { jobs = [] } = await github.request(
          `/repos/${github.repo}/actions/runs/${run.id}/jobs`,
        );
        for (const job of jobs) {
          const text = await github
            .request(`/repos/${github.repo}/actions/jobs/${job.id}/logs`, { raw: true })
            .catch(() => "");
          entry.published.push(...parseOtaLog(text));
        }
      }
      result[app] = entry;
    } catch (error) {
      result[app] = { state: "unknown", detail: error.message };
    }
  }
  return result;
}

const seconds = (from, to) =>
  from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 1000) : null;

export function renderMarkdown(summary) {
  const lines = [`## Delivery of \`${summary.sha.slice(0, 7)}\``, ""];
  lines.push(
    `Pushed ${summary.pushedAt ?? "unknown"}. Verdict: **${summary.ok ? "live" : "not proven live"}**.`,
    "",
  );
  lines.push(
    "| Project | Cloudflare check | Deployed (s after push) | Live revision | Evidence | Watch paths | OG | AASA |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const [name, entry] of Object.entries(summary.projects ?? {})) {
    const check = entry.check
      ? `${entry.check.status}/${entry.check.conclusion ?? "-"}`
      : entry.expected === false
        ? "not required"
        : "missing";
    const live = entry.result
      ? entry.result.state === "live-via-newer"
        ? `superseded, live via \`${entry.supersededBy.slice(0, 7)}\``
        : entry.result.state
      : "unknown";
    lines.push(
      `| ${name} | ${check} | ${seconds(summary.pushedAt, entry.check?.completedAt) ?? "-"} | ${live} | ${entry.result?.evidence ?? entry.result?.detail ?? "-"} | ${entry.shadowAffected ? "build" : "skip"} | ${summary.endpoints?.og ?? "-"} | ${summary.endpoints?.aasa ?? "-"} |`,
    );
  }
  lines.push("", "| OTA app | State | Runtime | Platforms |", "| --- | --- | --- | --- |");
  for (const [app, entry] of Object.entries(summary.ota ?? {})) {
    const published = entry.published?.length ? entry.published : [{}];
    for (const item of published) {
      lines.push(
        `| ${app} | ${entry.state} | ${item.runtime ?? "-"} | ${item.platforms?.join(", ") || "-"} |`,
      );
    }
  }
  lines.push(
    "",
    "OTA rows show what EAS accepted; installed apps adopt updates on their next launches.",
  );
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------- replay

const quantile = (values, q) => {
  const sorted = values.filter((value) => value != null).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
};

/**
 * Pure replay over main's history. `commits` is oldest first, each
 * { sha, classified, runs: { project: { conclusion, completedAt, marker } } }.
 * For a skipped project, compares its marker with the newest successful
 * deployment since the latest relevant commit. A mismatch means the proposed
 * watch paths would have kept a stale build live.
 */
export function evaluateReplay(commits, verifications) {
  const index = new Map(commits.map((commit, position) => [commit.sha, position]));
  const rows = [];
  for (const run of verifications) {
    const position = index.get(run.sha);
    if (position == null) continue;
    const commit = commits[position];
    const projects = {};
    for (const name of Object.keys(PROJECTS)) {
      const own = commit.runs[name];
      const affected = commit.classified.projects[name];
      const deployed = (entry) =>
        entry.runs[name]?.conclusion === "success" && entry.runs[name].marker;
      // baseline: newest deployment at or after the latest relevant commit.
      // previous: newest earlier deployment of any commit.
      let baseline = null;
      let previous = null;
      let searching = true;
      for (let i = position - 1; i >= 0 && (searching || !previous); i--) {
        const earlier = commits[i];
        if (deployed(earlier)) {
          previous ??= earlier;
          if (searching) baseline ??= earlier;
        }
        if (earlier.classified.projects[name]) searching = false;
        if (baseline) searching = false;
      }
      const ownMarker = own?.conclusion === "success" ? own.marker : null;
      let shadow;
      if (affected) shadow = "build";
      else if (!ownMarker || !baseline) shadow = "skip-unverifiable";
      else shadow = ownMarker === baseline.runs[name].marker ? "skip-identical" : "skip-mismatch";
      projects[name] = {
        affected,
        conclusion: own?.conclusion ?? "missing",
        superseded: !own || !SETTLED.has(own.conclusion),
        deployedSeconds: seconds(run.createdAt, own?.completedAt),
        shadow,
        baseline: affected ? null : (baseline?.sha ?? null),
        // Marker differs from the previous deployment of this project. False
        // on a build means nothing observable changed at the marker URLs.
        changed: ownMarker && previous ? ownMarker !== previous.runs[name].marker : null,
      };
    }
    rows.push({
      runId: run.id,
      sha: run.sha,
      createdAt: run.createdAt,
      conclusion: run.conclusion,
      actionSeconds: seconds(run.startedAt ?? run.createdAt, run.updatedAt),
      reasons: commit.classified.reasons,
      projects,
    });
  }
  const totals = {};
  for (const name of Object.keys(PROJECTS)) {
    const values = rows.map((row) => row.projects[name]);
    const count = (predicate) => values.filter(predicate).length;
    totals[name] = {
      build: count((value) => value.shadow === "build"),
      skipIdentical: count((value) => value.shadow === "skip-identical"),
      skipMismatch: count((value) => value.shadow === "skip-mismatch"),
      skipUnverifiable: count((value) => value.shadow === "skip-unverifiable"),
      buildUnchanged: count((value) => value.shadow === "build" && value.changed === false),
      failed: count((value) => FAILED.has(value.conclusion)),
      superseded: count((value) => value.superseded),
      deployedP50: quantile(
        values.map((value) => value.deployedSeconds),
        0.5,
      ),
      deployedP90: quantile(
        values.map((value) => value.deployedSeconds),
        0.9,
      ),
    };
  }
  const actions = rows.map((row) => row.actionSeconds);
  return {
    runs: rows.length,
    actionP50: quantile(actions, 0.5),
    actionP90: quantile(actions, 0.9),
    totals,
    rows,
  };
}

async function replay({ github, limit, log = console.log }) {
  const { workflow_runs: runs } = await github.request(
    `/repos/${github.repo}/actions/workflows/deploy-pages.yml/runs?branch=main&event=push&status=completed&per_page=${limit}`,
  );
  const verifications = runs.slice(0, limit).map((run) => ({
    id: run.id,
    sha: run.head_sha,
    createdAt: run.created_at,
    startedAt: run.run_started_at,
    updatedAt: run.updated_at,
    conclusion: run.conclusion,
  }));
  const oldest = verifications.map((run) => Date.parse(run.createdAt)).sort((a, b) => a - b)[0];
  // Lookback so the first runs have an earlier deployment to compare with.
  const since = new Date(oldest - 3 * 86_400_000).toISOString();
  const shas = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await github.request(
      `/repos/${github.repo}/commits?sha=main&since=${since}&per_page=100&page=${page}`,
    );
    shas.push(...batch.map((commit) => commit.sha));
    if (batch.length < 100) break;
  }
  shas.reverse();
  const markers = new Map();
  const commits = [];
  for (const sha of shas) {
    const detail = await github.request(`/repos/${github.repo}/commits/${sha}`);
    const files = detail.files ?? [];
    const classified = classifyChange(files, {
      complete: detail.parents?.length === 1 && files.length < 300,
    });
    const checks = await github.checkRuns(sha);
    const runs = {};
    for (const name of Object.keys(PROJECTS)) {
      const run = checks[name];
      let marker = null;
      if (run?.conclusion === "success" && run.previewHost) {
        if (!markers.has(run.previewHost))
          markers.set(run.previewHost, await fetchMarker(run.previewHost));
        marker = markers.get(run.previewHost);
      }
      runs[name] = run && {
        conclusion: run.status === "completed" ? run.conclusion : run.status,
        completedAt: run.completedAt,
        marker,
      };
    }
    commits.push({ sha, classified, runs });
    log(
      `${sha.slice(0, 7)} ${
        Object.entries(classified.projects)
          .filter(([, v]) => v)
          .map(([k]) => k)
          .join("+") || "none"
      } [${classified.reasons.join(",")}]`,
    );
  }
  return {
    generatedAt: new Date().toISOString(),
    commits,
    verifications,
    proposedWatchPaths: WATCH_PATHS,
    ...evaluateReplay(commits, verifications),
  };
}

// ---------------------------------------------------------------- CLI

function option(args, name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const github = createGitHub({
    token: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN,
    repo: process.env.REPO ?? process.env.GITHUB_REPOSITORY ?? "joshlebed/workshop",
  });
  const out = option(args, "out");
  const write = (value) => {
    if (out) writeFileSync(out, `${JSON.stringify(value, null, 2)}\n`);
  };
  if (command === "verify") {
    // Only an explicit --sha; without one, verify current main (manual runs).
    let sha = option(args, "sha");
    if (!sha) sha = (await github.request(`/repos/${github.repo}/commits/main`)).sha;
    if (process.env.PUSH_BEFORE && !/^[0-9a-f]{40}$/.test(process.env.PUSH_BEFORE))
      throw new Error("Invalid push base");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("--sha must be a full commit SHA");
    const result = await verify({
      github,
      sha,
      before: process.env.PUSH_BEFORE,
      timeoutMs: Number(option(args, "timeout", "600")) * 1000,
    });
    write(result);
    for (const [name, entry] of Object.entries(result.projects)) {
      const mark = entry.result.ok ? "✓" : "✗";
      console.log(
        `${mark} ${name}: ${entry.result.state}${entry.supersededBy ? ` via ${entry.supersededBy}` : ""} ${entry.result.evidence ?? entry.result.detail ?? ""}`,
      );
    }
    if (!result.ok) {
      console.log("  A newer commit only counts once its own build of that project is live.");
      console.log("  Are both Pages Git integrations still connected? dash.cloudflare.com → Pages");
      process.exitCode = 1;
    }
  } else if (command === "summarize") {
    const input = option(args, "in");
    const base =
      input && existsSync(input)
        ? JSON.parse(readFileSync(input, "utf8"))
        : { sha: process.env.SHA, projects: {}, ok: false };
    const pushed = Number(process.env.PUSHED_AT);
    const summary = {
      ...base,
      pushedAt:
        Number.isFinite(pushed) && pushed > 0 ? new Date(pushed * 1000).toISOString() : null,
      endpoints: {
        og: process.env.OG_OUTCOME ?? "unknown",
        aasa: process.env.AASA_OUTCOME ?? "unknown",
      },
      ota: await otaSummary(github, base.sha),
    };
    summary.ok =
      Boolean(base.ok) &&
      summary.endpoints.og === "success" &&
      summary.endpoints.aasa === "success";
    write(summary);
    const markdown = renderMarkdown(summary);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
    console.log(markdown);
  } else if (command === "replay") {
    // --from re-evaluates a saved replay without calling GitHub or Cloudflare.
    const from = option(args, "from");
    const saved = from ? JSON.parse(readFileSync(from, "utf8")) : null;
    const result = saved
      ? {
          ...saved,
          ...evaluateReplay(saved.commits, saved.verifications),
        }
      : await replay({ github, limit: Number(option(args, "limit", "40")) });
    write(result);
    console.log(
      JSON.stringify(
        {
          runs: result.runs,
          actionP50: result.actionP50,
          actionP90: result.actionP90,
          totals: result.totals,
        },
        null,
        2,
      ),
    );
  } else {
    console.error("usage: pages-delivery.mjs verify|summarize|replay [options]");
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
