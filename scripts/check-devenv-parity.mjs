#!/usr/bin/env node
// Fails when the Niteshift and Amp dev environments drift apart.
//
// Both platforms must run the same services with the same commands, ports and
// env, and both lifecycle entry points must hand off to the shared
// scripts/devenv/ scripts. Platform-only fields (Amp portals/health) are
// ignored. Run: node scripts/check-devenv-parity.mjs
import { readFileSync } from "node:fs";
import { parse } from "yaml";

const errors = [];

/** @param {unknown} value */
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : {};
}

/** @param {Record<string, unknown>} svc @param {Record<string, string>} env */
function shape(svc, env) {
  return JSON.stringify({
    command: String(svc.command ?? "").trim(),
    port: svc.port ?? null,
    env: Object.fromEntries(Object.entries(env).sort(([a], [b]) => a.localeCompare(b))),
  });
}

const niteshift = new Map();
const nsDoc = asRecord(parse(readFileSync(".niteshift/services.yaml", "utf8")));
for (const raw of Array.isArray(nsDoc.services) ? nsDoc.services : []) {
  const svc = asRecord(raw);
  const env = {};
  for (const e of Array.isArray(svc.environment) ? svc.environment : []) {
    const entry = asRecord(e);
    env[String(entry.name)] = String(entry.value);
  }
  niteshift.set(String(svc.name), shape(svc, env));
}

const amp = new Map();
const ampDoc = asRecord(parse(readFileSync(".amp/services.yaml", "utf8")));
for (const [name, raw] of Object.entries(asRecord(ampDoc.services))) {
  const svc = asRecord(raw);
  const env = Object.fromEntries(Object.entries(asRecord(svc.env)).map(([k, v]) => [k, String(v)]));
  amp.set(name, shape(svc, env));
}

for (const name of new Set([...niteshift.keys(), ...amp.keys()])) {
  if (!niteshift.has(name)) errors.push(`service "${name}" is only in .amp/services.yaml`);
  else if (!amp.has(name)) errors.push(`service "${name}" is only in .niteshift/services.yaml`);
  else if (niteshift.get(name) !== amp.get(name)) {
    errors.push(
      `service "${name}" differs:\n  niteshift: ${niteshift.get(name)}\n  amp:       ${amp.get(name)}`,
    );
  }
}
for (const [name, s] of [...niteshift, ...amp]) {
  if (!JSON.parse(s).command.startsWith("scripts/devenv/")) {
    errors.push(`service "${name}" must run a scripts/devenv/ wrapper, not an inline command`);
  }
}

for (const [file, target] of [
  [".niteshift/setup", "scripts/devenv/setup.sh"],
  [".agents/setup", "scripts/devenv/setup.sh"],
  [".niteshift/resume", "scripts/devenv/resume.sh"],
  [".agents/resume", "scripts/devenv/resume.sh"],
]) {
  if (!readFileSync(file, "utf8").includes(target)) {
    errors.push(`${file} must exec ${target}`);
  }
}

if (errors.length > 0) {
  console.error(`Dev environment drift (Niteshift vs Amp):\n- ${errors.join("\n- ")}`);
  console.error("Change the shared scripts in scripts/devenv/ and keep both manifests in step.");
  process.exit(1);
}
console.log(`devenv parity ok: ${niteshift.size} services match across Niteshift and Amp`);
