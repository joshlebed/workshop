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
// Needs AWS credentials that can read /workshop-prod/* with decryption (both
// CI roles can). Never prints a value; fails the step if it can't read them,
// so a job never runs unmasked by accident.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const PREFIX = "/workshop-prod";
// Shorter values ("on", "prod") would mask ordinary words all over the log.
const MIN_LENGTH = 8;

function secretValues() {
  const raw = execFileSync(
    "aws",
    [
      "ssm",
      "get-parameters-by-path",
      "--path",
      PREFIX,
      "--recursive",
      "--with-decryption",
      "--query",
      "Parameters[?Type=='SecureString'].Value",
      "--output",
      "json",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16 * 1024 * 1024 },
  );
  const values = JSON.parse(raw);
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error(`no SecureString parameters readable under ${PREFIX}`);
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
