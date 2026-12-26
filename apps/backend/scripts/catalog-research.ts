/**
 * Catalog research — read-only. Everything the daily catalog audit task needs
 * to write a game's parser and formatter (docs/catalog-ops-runbook.md →
 * "Research a game"): stored code, how its scores were read, and the distinct
 * share texts players posted, unread and picked ones first.
 *
 *   DATABASE_URL="$(scripts/db-url.sh readonly)" \
 *     pnpm --filter @workshop/backend run ops:catalog-research -- --game=qbdimes.io [--game=…] [--samples=15]
 *   … run ops:catalog-research -- --audit    # every candidate and every listed game that needs attention
 *
 * --game takes a uuid, registry key or normalized_url (repeatable, or comma-separated).
 * Prints JSON. No user ids or emails; `text` is real players' share text, so
 * keep it in the task transcript. Only `publicText` (links tokenized, @handles
 * dropped) may be committed as an example or quoted in a PR, after reading it.
 */

import { opsRead } from "../src/db/opsRead.js";
import { runCatalogAudit } from "../src/lib/catalogAudit.js";
import { findResearchGames, researchGame } from "../src/lib/catalogResearch.js";

const args = process.argv.slice(2);
const refs = args
  .filter((a) => a.startsWith("--game="))
  .flatMap((a) => a.slice("--game=".length).split(","))
  .map((r) => r.trim())
  .filter(Boolean);
const samples = Number(args.find((a) => a.startsWith("--samples="))?.split("=")[1] ?? 15);

if (args.includes("--audit")) {
  const report = await opsRead((db) => runCatalogAudit(new Date(), db));
  refs.push(...report.candidates.map((c) => c.gameId), ...report.unhealthy.map((h) => h.gameId));
}
if (refs.length === 0) {
  console.error(
    "usage: ops:catalog-research -- --game=<id|key|url> [--game=…] | --audit [--samples=15]",
  );
  process.exit(1);
}

const result = await opsRead(async (db) => {
  const { found, missing } = await findResearchGames([...new Set(refs)], db);
  const games = [];
  for (const game of found) games.push(await researchGame(game, { samples }, db));
  return { games, missing };
});
console.log(JSON.stringify(result, null, 2));
process.exit(0);
