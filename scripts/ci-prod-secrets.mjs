#!/usr/bin/env node
// Keeps prod secrets out of public CI output. This repo is public, so every
// Actions log, artifact, PR comment and issue it writes is public too.
//
//   node scripts/ci-prod-secrets.mjs mask
//     Registers every SecureString under /workshop-prod/ with the runner
//     (`::add-mask::`), so any later step in the job prints *** instead.
//     Multi-line values (the Apple .p8 key) are masked line by line, because
//     the runner matches masks per line.
//
//   node scripts/ci-prod-secrets.mjs redact <file>...
//     Rewrites each file with every such value replaced by ***. Masks only
//     cover the log; anything a step uploads, comments or files as an issue
//     must be redacted first.
//
// Why: Terraform prints a value in plain text when the state doesn't mark it
// sensitive (a value set by hand, or an imported resource). In Oct 2026 an
// OpenAI key was printed that way in public plan and apply logs. The Lambda's
// environment is now `sensitive(...)` in infra/lambda.tf; this is the
// backstop for whatever else Terraform, a provider or a script prints.
//
// Which parameters: every `/workshop-prod/...` name that infra/*.tf mentions
// (each SSM resource and each parameter a job reads), fetched with
// `ssm:GetParameters`. Not `GetParametersByPath`: the CI plan role is granted
// `parameter/workshop-prod/*`, which doesn't cover the path itself, so a
// by-path read is refused. A parameter made by hand and never named in infra/
// isn't masked; name it there (as neon_quota.tf does) if a job could print it.
//
// Needs AWS credentials that can read those parameters with decryption (both
// CI roles can). Never prints a value; fails the step if it reads none, so a
// job never runs unmasked by accident.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PREFIX = "/workshop-prod";
const INFRA = join(dirname(fileURLToPath(import.meta.url)), "..", "infra");
// Shorter values ("on", "prod") would mask ordinary words all over the log.
const MIN_LENGTH = 8;

function parameterNames() {
  const names = new Set();
  for (const file of readdirSync(INFRA).filter((f) => f.endsWith(".tf"))) {
    const text = readFileSync(join(INFRA, file), "utf8");
    for (const m of text.matchAll(/"\/\$\{local\.prefix\}(\/[A-Za-z0-9_./-]+)"/g))
      names.add(PREFIX + m[1]);
    for (const m of text.matchAll(/\/workshop-prod(\/[A-Za-z0-9_./-]+)/g)) names.add(PREFIX + m[1]);
  }
  return [...names].sort();
}

function secretValues() {
  const names = parameterNames();
  const values = [];
  // GetParameters takes at most 10 names; a name that doesn't exist (yet) is
  // returned under InvalidParameters, not as an error.
  for (let i = 0; i < names.length; i += 10) {
    const raw = execFileSync(
      "aws",
      [
        "ssm",
        "get-parameters",
        "--names",
        ...names.slice(i, i + 10),
        "--with-decryption",
        "--query",
        "Parameters[?Type=='SecureString'].Value",
        "--output",
        "json",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16 * 1024 * 1024 },
    );
    const batch = JSON.parse(raw);
    if (Array.isArray(batch)) values.push(...batch);
  }
  if (values.length === 0) {
    throw new Error(
      `no SecureString parameters readable from ${names.length} names under ${PREFIX}`,
    );
  }
  const out = new Set();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const parts = [value, ...value.split(/\r?\n/)];
    // JSON parameters (the Discord bot config) hold several secrets: mask
    // each string inside it too, since a tool may print one field alone.
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object") {
        for (const field of Object.values(parsed)) if (typeof field === "string") parts.push(field);
      }
    } catch {}
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.length >= MIN_LENGTH && !trimmed.startsWith("-----")) out.add(trimmed);
    }
  }
  // Longest first, so a value that contains another is replaced whole.
  return [...out].sort((a, b) => b.length - a.length);
}

const [mode, ...files] = process.argv.slice(2);
const values = secretValues();

if (mode === "mask") {
  for (const value of values) process.stdout.write(`::add-mask::${value}\n`);
  console.log(`masked ${values.length} values from ${PREFIX}`);
} else if (mode === "redact" && files.length > 0) {
  for (const file of files) {
    let text = readFileSync(file, "utf8");
    let hits = 0;
    for (const value of values) {
      const parts = text.split(value);
      hits += parts.length - 1;
      text = parts.join("***");
    }
    writeFileSync(file, text);
    console.log(`${file}: redacted ${hits} occurrence(s)`);
  }
} else {
  console.error("usage: ci-prod-secrets.mjs mask | redact <file>...");
  process.exit(2);
}
