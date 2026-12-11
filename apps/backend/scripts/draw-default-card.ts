// Draws HighScore's own link-preview card ("HighScore / Compete in daily
// games") to apps/highscore/public/og/default.png, where Cloudflare Pages
// serves it as a plain file. Run it again after changing the brand mark, the
// background or the card layout:
//
//   pnpm --filter @workshop/backend run og:default-card
//
// The words must match HIGH_SCORE_OG_TITLE / HIGH_SCORE_OG_DESCRIPTION in
// apps/highscore/functions/_lib/og.ts.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { drawTextCard } from "../src/lib/textCard.js";

const publicDir = fileURLToPath(new URL("../../highscore/public/", import.meta.url));
const out = `${publicDir}og/default.png`;

const png = await drawTextCard(
  { title: { before: "HighScore", name: "", after: "" }, subtitle: "Compete in daily games" },
  { subtitleFont: await readFile(`${publicDir}fonts/Inter-500.ttf`) },
);
if (!png) throw new Error("the card could not be drawn");
await mkdir(dirname(out), { recursive: true });
await writeFile(out, png);
console.log(`wrote ${out} (${png.byteLength} bytes)`);
