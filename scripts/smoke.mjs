#!/usr/bin/env node
// Browser tests for the web apps: `pnpm smoke <workshop|highscore|all>`, or
// `pnpm e2e` for the whole tests/e2e suite (the same runner with --e2e).
//
//   pnpm smoke highscore            reuse whatever is already up, start the rest
//   pnpm smoke all --reuse          only use running services; fail if one isn't ready
//   pnpm smoke workshop --fresh     start backend + app here; ports must be free
//   pnpm smoke all --install-browser   fetch Chromium while the servers start (CI)
//   pnpm smoke all -- --headed      anything after `--` goes to `playwright test`
//   pnpm e2e --fresh                the full suite; takes the same flags
//   pnpm e2e -- list-flow           one spec from it
//
// What it guarantees before Playwright runs:
//   • backend :8787 answers /health, reaches its database (/health/db) and has
//     the dev sign-in route on (scratch users are minted through it);
//   • each requested app serves its own HTML shell *and* a compiled bundle
//     (Metro answers the HTML long before the bundle builds);
//   • a backend this script starts gets its own new, migrated database
//     (`workshop_smoke_<stamp>`, dropped afterwards unless --keep-db), no
//     model keys, and synthetic data only: the specs mint scratch users.
// And after: every expected test ran and passed. A skipped, flaky, failed or
// missing test fails the command. The full suite retries on CI, so there a flaky
// test is listed and passes; a skipped one fails on CI and is listed elsewhere.
//
// The apps derive the API from the page's host (localhost → :8787) and the
// backend allows only the dev origins, so the ports are fixed: backend :8787,
// HighScore :8082, Workshop :8083. To run --fresh in a Niteshift sandbox,
// stop the supervised services first (`ns services stop backend highscore
// workshop`) and start them again after (`ns services up`).
//
// Environment: SMOKE_ADMIN_DATABASE_URL (server to create the fresh database
// on; default the backend's DATABASE_URL), SMOKE_DATABASE_URL (the database a
// reused backend uses; default apps/backend/.env's DATABASE_URL),
// SMOKE_ARTIFACTS_DIR (logs, report, screenshots; default
// test-results/smoke/<stamp>), SMOKE_READY_TIMEOUT_S (default 420).

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BACKEND_PORT = 8787;
const APPS = {
  highscore: { filter: "highscore-app", port: 8082, title: "HighScore", tests: 9 },
  workshop: { filter: "workshop-app", port: 8083, title: "Workshop.dev", tests: 4 },
};
const READY_TIMEOUT_MS = Number(process.env.SMOKE_READY_TIMEOUT_S ?? 420) * 1000;

class SmokeError extends Error {}

function usage(message) {
  if (message) console.error(`smoke: ${message}`);
  console.error(
    "usage: pnpm smoke <workshop|highscore|all> | pnpm e2e [--reuse | --fresh] [--keep-db] [--install-browser] [-- <playwright args>]",
  );
  process.exit(2);
}

function parseArgs(argv) {
  const sep = argv.indexOf("--");
  const own = sep === -1 ? argv : argv.slice(0, sep);
  const passthrough = sep === -1 ? [] : argv.slice(sep + 1);
  let target = null;
  let mode = "auto";
  let keepDb = false;
  let installBrowser = false;
  let e2e = false;
  for (const arg of own) {
    if (arg === "--reuse" || arg === "--fresh") {
      if (mode !== "auto") usage("--reuse and --fresh are exclusive");
      mode = arg.slice(2);
    } else if (arg === "--keep-db") keepDb = true;
    else if (arg === "--install-browser") installBrowser = true;
    else if (arg === "--e2e") e2e = true;
    else if (arg === "-h" || arg === "--help") usage();
    else if (!target && (arg === "all" || Object.hasOwn(APPS, arg))) target = arg;
    else usage(`unknown argument: ${arg}`);
  }
  if (!target) usage("name an app");
  if (e2e && target !== "all") usage("--e2e runs both apps");
  const apps = target === "all" ? Object.keys(APPS) : [target];
  return { apps, mode, keepDb, installBrowser, e2e, passthrough };
}

function log(message) {
  console.log(`→ ${message}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, init = {}, timeoutMs = 5000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

/** True when something accepts connections on the port. */
async function portOpen(port) {
  try {
    await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(3000) });
    return true;
  } catch (error) {
    const code = error?.cause?.code;
    return !(code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EADDRNOTAVAIL");
  }
}

// --- Readiness probes: resolve { ready: true } / { ready: false, why } or throw (fatal). ---

async function probeBackend() {
  const base = `http://localhost:${BACKEND_PORT}`;
  try {
    const health = await request(`${base}/health`);
    if (health.status !== 200 || !health.text.includes("workshop-api"))
      return { ready: false, why: `/health → ${health.status}` };
    const db = await request(`${base}/health/db`);
    if (db.status !== 200) return { ready: false, why: `/health/db → ${db.status}` };
    // An empty body is a 400 when dev sign-in is on and a 404 when it is off.
    const dev = await request(`${base}/v1/auth/dev`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    if (dev.status === 404)
      throw new SmokeError("backend on :8787 has DEV_AUTH_ENABLED off; scratch users need it");
    if (dev.status === 429) return { ready: false, why: "auth rate limit (waiting it out)" };
    if (dev.status !== 400) return { ready: false, why: `/v1/auth/dev probe → ${dev.status}` };
    return { ready: true };
  } catch (error) {
    if (error instanceof SmokeError) throw error;
    return { ready: false, why: error?.cause?.code ?? error?.name ?? String(error) };
  }
}

async function probeApp(name) {
  const { port, title } = APPS[name];
  const base = `http://localhost:${port}`;
  try {
    const html = await request(`${base}/`, {}, 15_000);
    if (html.status !== 200) return { ready: false, why: `/ → ${html.status}` };
    const seen = html.text.match(/<title>([^<]*)<\/title>/)?.[1];
    if (seen !== title)
      throw new SmokeError(`:${port} serves "${seen ?? "no title"}", expected ${title}`);
    const src = html.text.match(/<script[^>]+src="([^"]+\.bundle[^"]*)"/)?.[1];
    if (!src) return { ready: false, why: "no bundle script in the HTML shell" };
    // The first request makes Metro build the bundle; allow it the time.
    const bundle = await request(new URL(src, base).href, {}, 300_000);
    const type = bundle.headers.get("content-type") ?? "";
    if (bundle.status !== 200 || !type.includes("javascript"))
      return { ready: false, why: `bundle → ${bundle.status} ${bundle.text.slice(0, 200)}` };
    return { ready: true };
  } catch (error) {
    if (error instanceof SmokeError) throw error;
    return { ready: false, why: error?.cause?.code ?? error?.name ?? String(error) };
  }
}

function tail(path, lines = 40) {
  if (!path || !existsSync(path)) return "";
  return readFileSync(path, "utf8").split("\n").slice(-lines).join("\n");
}

async function waitReady(label, probe, child) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let last = "";
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode))
      throw new SmokeError(
        `${label} exited (${child.signalCode ?? child.exitCode}) before it was ready:\n${tail(child.logPath)}`,
      );
    const result = await probe();
    if (result.ready) {
      log(`${label} ready`);
      return;
    }
    if (result.why !== last) {
      console.log(`  waiting for ${label}: ${result.why}`);
      last = result.why;
    }
    await sleep(500);
  }
  throw new SmokeError(
    `${label} not ready after ${READY_TIMEOUT_MS / 1000}s (last: ${last})${child ? `\n${tail(child.logPath)}` : ""}`,
  );
}

// --- Processes this script starts ---

const children = [];

function start(label, args, env, logPath) {
  const fd = openSync(logPath, "a");
  const child = spawn("pnpm", args, { cwd: ROOT, env, detached: true, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  child.logPath = logPath;
  child.label = label;
  children.push(child);
  log(`started ${label} (pid ${child.pid}, log ${logPath})`);
  return child;
}

// pnpm may exit on SIGTERM before Metro. Wait for the whole process group.
async function stopGroup({ pid }) {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGTERM");
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      process.kill(-pid, 0);
    }
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

// --- The fresh database ---

function requireLocalDatabase(url) {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
    throw new SmokeError("use a local Postgres server for smoke databases");
  }
}

function postgresClient(url) {
  const require = createRequire(join(ROOT, "apps/backend/package.json"));
  const postgres = require("postgres");
  return postgres(url, { max: 1, onnotice: () => {} });
}

function withDatabase(url, name) {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

async function createDatabase(adminUrl, name) {
  const db = postgresClient(withDatabase(adminUrl, "postgres"));
  // CI starts Postgres in the background, so it may still be booting.
  const deadline = Date.now() + 90_000;
  try {
    for (;;) {
      try {
        await db.unsafe(`create database "${name}"`);
        return;
      } catch (error) {
        // 57P03: accepting connections, still starting up.
        const booting = ["ECONNREFUSED", "ECONNRESET", "CONNECTION_CLOSED", "57P03"];
        if (!booting.includes(error.code)) throw error;
        if (Date.now() > deadline)
          throw new SmokeError(`no Postgres server answered in 90s (${error.code})`);
        await sleep(500);
      }
    }
  } finally {
    await db.end({ timeout: 5 });
  }
}

async function dropDatabase(adminUrl, name) {
  const db = postgresClient(withDatabase(adminUrl, "postgres"));
  try {
    await db.unsafe(`drop database if exists "${name}" with (force)`);
  } finally {
    await db.end({ timeout: 5 });
  }
}

// --- Results ---

function collectResults(reportPath) {
  if (!existsSync(reportPath)) throw new SmokeError(`no Playwright report at ${reportPath}`);
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const tests = [];
  const walk = (suite, titles) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        tests.push({
          project: t.projectName,
          title: [...titles, spec.title].filter(Boolean).join(" › "),
          status: t.status,
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, [...titles, child.title]);
  };
  for (const suite of report.suites ?? []) walk(suite, []);
  return { tests, errors: report.errors ?? [] };
}

function verifyResults({ tests, errors }, apps, filtered) {
  const problems = errors.map((e) => `error: ${e.message?.split("\n")[0] ?? String(e)}`);
  for (const t of tests) {
    if (t.status !== "expected") problems.push(`${t.status}: [${t.project}] ${t.title}`);
  }
  for (const app of apps) {
    const ran = tests.filter((t) => t.project === app).length;
    const want = filtered ? 1 : APPS[app].tests;
    if (ran < want) problems.push(`missing: [${app}] ran ${ran} test(s), expected ${want}`);
  }
  return problems;
}

function verifyE2e({ tests, errors }) {
  const problems = errors.map((e) => `error: ${e.message?.split("\n")[0] ?? String(e)}`);
  if (!tests.length) problems.push("missing: no test ran");
  for (const t of tests) {
    if (t.status === "expected") continue;
    const line = `${t.status}: ${t.title}`;
    if (t.status === "flaky" || (t.status === "skipped" && !process.env.CI)) log(line);
    else problems.push(line);
  }
  return problems;
}

// --- Main ---

async function main() {
  const { apps, mode, keepDb, installBrowser, e2e, passthrough } = parseArgs(process.argv.slice(2));
  const suite = e2e ? "e2e" : "smoke";
  const stamp = `${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}_${process.pid}`;
  const artifacts = resolve(
    process.env.SMOKE_ARTIFACTS_DIR ?? join(ROOT, "test-results", suite, stamp),
  );
  mkdirSync(artifacts, { recursive: true });
  const envPath = join(ROOT, "apps/backend/.env");
  const dotenv = existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : {};
  let freshDb = null;
  let adminUrl = null;
  let databaseUrl =
    process.env.SMOKE_DATABASE_URL ?? dotenv.DATABASE_URL ?? process.env.DATABASE_URL;

  const cleanup = async () => {
    await Promise.all(children.map(stopGroup));
    if (freshDb && !keepDb) {
      await dropDatabase(adminUrl, freshDb);
      log(`dropped database ${freshDb}`);
    } else if (freshDb) log(`kept database ${freshDb} (--keep-db)`);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      console.error(`smoke: ${signal}, cleaning up`);
      void cleanup().finally(() => process.exit(130));
    });
  }

  try {
    // Decide per service: reuse a running one, or start it here.
    const plan = [
      { name: "backend", port: BACKEND_PORT },
      ...apps.map((a) => ({ name: a, port: APPS[a].port })),
    ];
    for (const item of plan) {
      const open = await portOpen(item.port);
      if (mode === "reuse" && !open)
        throw new SmokeError(`--reuse: nothing is running on :${item.port} (${item.name})`);
      if (mode === "fresh" && open)
        throw new SmokeError(
          `--fresh: :${item.port} (${item.name}) is in use. Stop it first (in a Niteshift sandbox: ns services stop ${item.name}).`,
        );
      item.reuse = open;
    }

    // Everything slow starts now and is waited for together: both Metro
    // builds, the browser download and the backend with its database.
    const waits = [];
    for (const item of plan.slice(1)) {
      if (item.reuse) log(`reusing ${item.name} on :${item.port}`);
      const child = item.reuse
        ? undefined
        : start(
            item.name,
            [
              "--filter",
              APPS[item.name].filter,
              "exec",
              "expo",
              "start",
              "--web",
              "--port",
              String(item.port),
            ],
            {
              ...process.env,
              // Same env as the supervised services, so Metro's cache stays valid.
              EXPO_PUBLIC_DEV_AUTH: "1",
              DEV_API_PROXY_PORT: String(BACKEND_PORT),
              EXPO_NO_TELEMETRY: "1",
              CI: "1",
            },
            join(artifacts, `${item.name}.log`),
          );
      waits.push(() => waitReady(item.name, () => probeApp(item.name), child));
    }
    if (installBrowser) {
      const child = start(
        "browser install",
        ["exec", "playwright", "install", "--only-shell", "chromium"],
        process.env,
        join(artifacts, "browser.log"),
      );
      const exited = new Promise((done) => child.once("close", done));
      waits.push(async () => {
        const code = await exited;
        if (code !== 0)
          throw new SmokeError(`browser install exited ${code}:\n${tail(child.logPath)}`);
        log("browser ready");
      });
    }

    const startBackend = async () => {
      if (plan[0].reuse) {
        log("reusing backend on :8787");
        if (!databaseUrl)
          throw new SmokeError("set SMOKE_DATABASE_URL to the running backend's database");
        requireLocalDatabase(databaseUrl);
        await waitReady("backend", probeBackend);
      } else {
        adminUrl =
          process.env.SMOKE_ADMIN_DATABASE_URL ?? dotenv.DATABASE_URL ?? process.env.DATABASE_URL;
        if (!adminUrl)
          throw new SmokeError(
            "set SMOKE_ADMIN_DATABASE_URL (a Postgres server to create the smoke database on)",
          );
        requireLocalDatabase(adminUrl);
        const name = `workshop_smoke_${stamp}_${randomBytes(4).toString("hex")}`;
        databaseUrl = withDatabase(adminUrl, name);
        await createDatabase(adminUrl, name);
        freshDb = name;
        log(`created database ${freshDb}`);
        const backendEnv = {
          ...process.env,
          STAGE: "local",
          PORT: String(BACKEND_PORT),
          DATABASE_URL: databaseUrl,
          DEV_AUTH_ENABLED: "1",
          SESSION_SECRET: randomBytes(32).toString("hex"),
          // Deterministic: no model calls. Posts use the seeded catalog parsers.
          DISCORD_NOTIFY_WEBHOOK_URL: "",
          DISCORD_HIGHSCORE_USAGE_WEBHOOK_URL: "",
          DISCORD_HIGHSCORE_ALERTS_WEBHOOK_URL: "",
          EXPO_PUSH_URL: "http://127.0.0.1:9911/push",
          OPENAI_API_KEY: "",
          TYPESAFE_API_KEY: "",
          LOG_LEVEL: process.env.LOG_LEVEL ?? "info",
        };
        const migrate = spawnSync("pnpm", ["--filter", "@workshop/backend", "run", "db:migrate"], {
          cwd: ROOT,
          env: backendEnv,
          encoding: "utf8",
        });
        if (migrate.status !== 0)
          throw new SmokeError(`migrations failed:\n${migrate.stdout}\n${migrate.stderr}`);
        log("migrated");
        const child = start(
          "backend",
          ["--filter", "@workshop/backend", "exec", "tsx", "src/server.ts"],
          backendEnv,
          join(artifacts, "backend.log"),
        );
        await waitReady("backend", probeBackend, child);
      }
    };

    await Promise.all([startBackend(), ...waits.map((wait) => wait())]);

    const report = join(artifacts, "results.json");
    const run = spawnSync(
      "pnpm",
      [
        "exec",
        "playwright",
        "test",
        ...(e2e ? [] : ["-c", "playwright.smoke.config.ts", ...apps.map((a) => `--project=${a}`)]),
        ...passthrough,
      ],
      {
        cwd: ROOT,
        stdio: "inherit",
        env: {
          ...process.env,
          WORKSHOP_E2E_API_URL: `http://localhost:${BACKEND_PORT}`,
          HIGHSCORE_E2E_URL: `http://localhost:${APPS.highscore.port}`,
          SMOKE_DATABASE_URL: databaseUrl,
          SMOKE_FRESH: freshDb ? "1" : "0",
          SMOKE_OUTPUT_DIR: join(artifacts, "playwright"),
          SMOKE_JSON_REPORT: report,
        },
      },
    );
    const results = collectResults(report);
    const problems = e2e
      ? verifyE2e(results)
      : verifyResults(results, apps, passthrough.length > 0);
    if (run.status !== 0 && problems.length === 0) problems.push(`playwright exited ${run.status}`);
    if (problems.length) {
      throw new SmokeError(`${suite} failed:\n  ${problems.join("\n  ")}\nartifacts: ${artifacts}`);
    }
    log(`${suite} passed (${apps.join(", ")}); artifacts: ${artifacts}`);
  } finally {
    await cleanup();
  }
}

main().catch((error) => {
  console.error(error instanceof SmokeError ? error.message : error);
  process.exit(1);
});
