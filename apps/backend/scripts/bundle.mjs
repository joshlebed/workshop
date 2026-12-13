#!/usr/bin/env node
import { spawn } from "node:child_process";
import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");

// The game-code sandbox runs in a worker thread (src/lib/gameCode), which
// needs its own entry file next to the handler. The QuickJS WASM binary is
// embedded in the JS (the "singlefile" variant), so this one file is the whole
// sandbox — nothing else to copy into the zip.
const GAME_CODE_WORKER_FILE = "gameCodeWorker.cjs";

// The icon rasterizer (src/lib/iconRaster.ts) is resvg compiled to
// WebAssembly. Its JS is bundled into the handler; the .wasm binary is copied
// beside it and read from disk on first use.
const RESVG_WASM_FILE = "resvg.wasm";

// The challenge card (src/lib/challengeCard.ts) draws these static files. They
// are HighScore's own (apps/highscore/public), copied beside the handler.
const CARD_ASSET_DIR = "card-assets";
const CARD_ASSET_FILES = ["og-bg.png", "icon-source.png", "fonts/Inter-700.ttf"];

// `--out-dir=<dir>` builds somewhere other than dist/ and `--no-zip` skips
// lambda.zip — the bundle test (src/lib/gameCode/bundle.test.ts) uses both to
// check the real build without touching the deployable artifacts.
const flags = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, ...value] = arg.replace(/^--/, "").split("=");
    return [key, value.join("=")];
  }),
);

// Static SDK imports otherwise become eager require() calls even on routes
// that never touch AWS. Expose the installed SDK's named exports as getters.
// Only names go into the zip. Node loads and caches the runtime SDK on first
// access. Dynamic imports (SSM) and the getters' own requires stay external.
const lazyAwsSdk = {
  name: "lazy-aws-sdk",
  setup(builder) {
    builder.onResolve({ filter: /^@aws-sdk\// }, ({ kind, path }) => {
      if (kind === "import-statement") return { path, namespace: "aws-sdk" };
    });
    builder.onLoad({ filter: /.*/, namespace: "aws-sdk" }, ({ path }) => {
      const names = Object.keys(createRequire(import.meta.url)(path));
      return {
        contents: `for (const name of ${JSON.stringify(names)}) {
          Object.defineProperty(exports, name, {
            enumerable: true, get: () => require(${JSON.stringify(path)})[name]
          });
        }`,
      };
    });
  },
};

async function run() {
  const outDir = resolve(projectRoot, flags.get("out-dir") || "dist");
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  await build({
    entryPoints: [resolve(projectRoot, "src/lambda.ts")],
    bundle: true,
    platform: "node",
    target: "node24",
    format: "cjs",
    outfile: resolve(outDir, "lambda.js"),
    sourcemap: true,
    minify: false,
    treeShaking: true,
    plugins: [lazyAwsSdk],
    external: [
      // Provided by Lambda runtime
      "@aws-sdk/*",
    ],
    banner: {
      js: "// Bundled Lambda handler for workshop/backend",
    },
    // Tells gameCode/runtime.ts to start the prebuilt worker instead of
    // bundling it from source (a branch that reads `import.meta.url`, which
    // CommonJS output doesn't have — hence the silenced warning).
    define: {
      __GAME_CODE_WORKER_FILE__: JSON.stringify(GAME_CODE_WORKER_FILE),
      __RESVG_WASM_FILE__: JSON.stringify(RESVG_WASM_FILE),
      __CARD_ASSET_DIR__: JSON.stringify(CARD_ASSET_DIR),
    },
    logOverride: { "empty-import-meta": "silent" },
    logLevel: "info",
  });

  await build({
    entryPoints: [resolve(projectRoot, "src/lib/gameCode/sandboxWorker.ts")],
    bundle: true,
    platform: "node",
    target: "node24",
    format: "cjs",
    outfile: resolve(outDir, GAME_CODE_WORKER_FILE),
    sourcemap: false,
    minify: false,
    logLevel: "info",
  });

  await copyFile(
    createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm"),
    resolve(outDir, RESVG_WASM_FILE),
  );

  for (const file of CARD_ASSET_FILES) {
    const dest = resolve(outDir, CARD_ASSET_DIR, file);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(resolve(projectRoot, "../highscore/public", file), dest);
  }

  // Include the drizzle migrations alongside the handler so a one-shot
  // Lambda invocation can run them from production.
  await copyDir(resolve(projectRoot, "drizzle"), resolve(outDir, "drizzle")).catch(() => {
    // drizzle dir may not exist yet on a fresh repo; that's fine.
  });

  if (flags.has("no-zip")) return;
  const zipPath = resolve(projectRoot, "lambda.zip");
  await rm(zipPath, { force: true });
  await zipDir(outDir, zipPath);
  console.log(`built ${zipPath}`);
}

async function copyDir(src, dest) {
  await mkdir(dest, { recursive: true });
  const entries = await readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = resolve(src, entry.name);
    const d = resolve(dest, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else await copyFile(s, d);
  }
}

function zipDir(dir, out) {
  return new Promise((resolvePromise, rejectPromise) => {
    const zip = spawn("zip", ["-qr", out, "."], { cwd: dir, stdio: "inherit" });
    zip.on("error", rejectPromise);
    zip.on("close", (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`zip exited ${code}`));
    });
  });
}

run().catch((err) => {
  console.error("bundle failed", err);
  process.exit(1);
});
