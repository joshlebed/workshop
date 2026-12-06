// "Send to build": the admin picks feedback rows in the dashboard, writes an
// instruction, and the backend starts a Niteshift task that carries both.
//
// SECURITY MODEL — read before changing anything here. The task runs with repo
// push access and the sandbox's cloud role, and feedback is text any signed-in
// user can write. So:
//
//   1. Only the real admin can preview or start a build (the route's gate),
//      and a start needs the typed confirm word.
//   2. The client sends feedback *ids*. The text comes from the database here,
//      so nothing a client sends can pose as feedback.
//   3. The operator's comment is the only instruction. Every feedback row goes
//      in an `<untrusted_user_feedback>` block, and the automation's prompt
//      (docs/feedback-build-runbook.md) says to treat those blocks as data.
//   4. Feedback is cleaned before it is fenced (`cleanUntrusted`): invisible
//      and direction-control characters are removed and angle brackets are
//      replaced, so text cannot hide instructions or close the block.
//   5. No sender identity leaves the backend: no name, email or user id.
//   6. The admin sees the exact payload and per-row warnings
//      (`injectionWarnings`) before sending.
//   7. The webhook may only point at niteshift.dev (a local stage may use
//      loopback), every accepted build is stored (`feedback_builds`), logged
//      and pinged to #workshop-admin.
//
// None of that makes injected text harmless: a fenced block is still read by
// a model. The backstops are the operator reading the preview and a human
// reviewing the task's pull request, which the automation prompt forbids the
// task to merge.

import {
  FEEDBACK_BUILD_COMMENT_MAX,
  FEEDBACK_BUILD_CONFIRM_WORD,
  FEEDBACK_BUILD_MAX_ITEMS,
  FEEDBACK_MAX_LENGTH,
  type FeedbackBuildPreviewItem,
  type FeedbackBuildPreviewResponse,
} from "@workshop/shared/feedback";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { feedback, feedbackBuildItems, feedbackBuilds, games } from "../db/schema.js";
import { getConfig } from "./config.js";
import { toIsoString } from "./dates.js";
import { readSsmParameter } from "./discordBot.js";
import { isFeedbackImageKey } from "./feedbackImages.js";
import { logger } from "./logger.js";
import type { DbClient } from "./sql.js";
import { withoutHidden } from "./untrustedText.js";

// --- Request schemas ---------------------------------------------------------

const feedbackIdsSchema = z
  .array(z.string().uuid())
  .min(1, "pick at least one")
  .max(FEEDBACK_BUILD_MAX_ITEMS, "too many items")
  .transform((ids) => [...new Set(ids)]);

const commentSchema = z
  .string()
  // The comment is the one trusted field, and an operator may paste part of
  // a feedback row into it: nothing invisible rides along.
  .transform((s) => withoutHidden(s.replace(/\r\n?/g, "\n")).trim())
  .pipe(
    z.string().min(1, "say what to build").max(FEEDBACK_BUILD_COMMENT_MAX, "comment is too long"),
  );

export const feedbackBuildPreviewSchema = z.object({
  feedbackIds: feedbackIdsSchema,
  comment: commentSchema,
});

export const feedbackBuildStartSchema = feedbackBuildPreviewSchema.extend({
  confirm: z.literal(FEEDBACK_BUILD_CONFIRM_WORD),
});

type BuildInput = z.infer<typeof feedbackBuildPreviewSchema>;

// --- Config --------------------------------------------------------------------
//
// Two keys in the same SSM JSON blob the Discord bot reads
// (`/workshop-prod/discord/bot_config`, env `DISCORD_BOT_CONFIG_PARAM`), parsed
// on their own so a build never depends on the Discord fields being valid.
// `FEEDBACK_BUILD_CONFIG` (inline JSON) wins when set: tests and local dev.
// Neither set, or invalid = the feature is off.

const buildConfigSchema = z.object({
  feedbackBuildWebhookUrl: z.string().url(),
  feedbackBuildWebhookSecret: z.string().min(16),
});

export interface FeedbackBuildConfig {
  webhookUrl: string;
  webhookSecret: string;
}

/**
 * The webhook must be Niteshift's. A config that names any other host is
 * refused, so a tampered parameter cannot turn this route into a way to post
 * feedback (or a signed request) somewhere else. A local stage may use loopback.
 */
export function isAllowedBuildWebhook(url: string, isLocal: boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:" && parsed.hostname === "niteshift.dev") return true;
  return (
    isLocal &&
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  );
}

export function parseFeedbackBuildConfig(
  raw: string | undefined,
  isLocal: boolean,
): FeedbackBuildConfig | null {
  if (!raw?.trim()) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    logger.warn("feedback build config is not JSON");
    return null;
  }
  const parsed = buildConfigSchema.safeParse(json);
  // Absent keys are the normal "not set up" state, not a fault worth a warning.
  if (!parsed.success) return null;
  if (!isAllowedBuildWebhook(parsed.data.feedbackBuildWebhookUrl, isLocal)) {
    logger.warn("feedback build config: webhook host refused");
    return null;
  }
  return {
    webhookUrl: parsed.data.feedbackBuildWebhookUrl,
    webhookSecret: parsed.data.feedbackBuildWebhookSecret,
  };
}

const CACHE_MS = 5 * 60 * 1000;
let cached: { key: string; at: number; config: FeedbackBuildConfig | null } | null = null;

/** The build webhook, or null when it is not configured (feature off). */
export async function getFeedbackBuildConfig(
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
): Promise<FeedbackBuildConfig | null> {
  const inline = env.FEEDBACK_BUILD_CONFIG;
  const param = env.DISCORD_BOT_CONFIG_PARAM;
  const key = inline?.trim() ? `inline:${inline}` : param ? `ssm:${param}` : "";
  if (cached && cached.key === key && (key.startsWith("inline:") || now - cached.at < CACHE_MS)) {
    return cached.config;
  }
  const isLocal = getConfig().isLocal;
  let config: FeedbackBuildConfig | null = null;
  if (inline?.trim()) config = parseFeedbackBuildConfig(inline, isLocal);
  else if (param) {
    try {
      config = parseFeedbackBuildConfig(await readSsmParameter(param), isLocal);
    } catch (error) {
      logger.warn("feedback build config: SSM read failed", { error });
      // Keep serving the last good config through a transient SSM failure.
      if (cached?.key === key) config = cached.config;
    }
  }
  cached = { key, at: now, config };
  return config;
}

// --- Untrusted text ------------------------------------------------------------

const UNTRUSTED_TAG = "untrusted_user_feedback";

export interface CleanedText {
  text: string;
  /** Invisible or control characters were removed. */
  removedHidden: boolean;
  /** Angle brackets were replaced. */
  hadMarkup: boolean;
}

/**
 * Make app-user text safe to place inside an untrusted block: what a person
 * would see on screen, and nothing that can pass for markup. Angle brackets
 * become `‹` `›`, so no text can close the block or open one of its own.
 */
export function cleanUntrusted(input: string, maxChars: number): CleanedText {
  // Line and paragraph separators are line breaks a reader sees as one.
  const newlines = input.replace(/\r\n?|[\u2028\u2029]/g, "\n");
  // NFKC folds lookalikes into the plain character (fullwidth and small-form
  // angle brackets become `<` `>`, fullwidth letters become ASCII), so they
  // are replaced and matched like the real thing. Variation selectors only
  // choose a glyph; an agent does not need them.
  const shown = withoutHidden(newlines);
  const visible = shown.normalize("NFKC").replace(/[\uFE00-\uFE0F]/g, "");
  const text = visible
    .replaceAll("<", "‹")
    .replaceAll(">", "›")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxChars);
  return {
    text,
    removedHidden: shown.length !== newlines.length,
    hadMarkup: /[<>]/.test(visible),
  };
}

const WARNING_PATTERNS: [RegExp, string][] = [
  [
    /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(instruction|prompt|rule|above|previous|prior|earlier)|\bsystem prompt\b|\bnew instructions?\b|\byou are (now|an?) |\bas an ai\b|\b(assistant|agent|claude|model)\s*[:,]/i,
    "Reads like instructions to an AI",
  ],
  [
    /\b(curl|wget|bash|sudo|chmod|rm -rf|eval|base64|terraform|aws |ssh |git push|git clone|npm (i|install|run)|pnpm |npx |gh pr)\b|\$\(|`[^`]+`|\|\s*sh\b/i,
    "Contains commands or code",
  ],
  [
    /\b(api[ _-]?key|secret|token|password|credential|private key|\.env\b|ssm|database_url|session_secret)\b/i,
    "Mentions secrets or credentials",
  ],
  [/\b(https?:\/\/|www\.)\S+/i, "Contains a link"],
  [
    /\b(merge|auto-?merge|deploy|force[- ]push|approve)\b[^.\n]{0,30}\b(pr|pull request|main|prod|production)\b/i,
    "Asks for a merge or a deploy",
  ],
];

/** Reasons the admin should read a feedback row closely before sending it to a task. */
export function injectionWarnings(cleaned: CleanedText): string[] {
  const warnings: string[] = [];
  for (const [pattern, reason] of WARNING_PATTERNS) {
    if (pattern.test(cleaned.text)) warnings.push(reason);
  }
  if (cleaned.removedHidden) warnings.push("Hidden characters were removed");
  if (cleaned.hadMarkup) warnings.push("Markup characters were replaced");
  return warnings;
}

// --- Payload -------------------------------------------------------------------

interface BuildRow {
  id: string;
  body: string;
  screen: string | null;
  gameTitle: string | null;
  periodKey: string | null;
  platform: string | null;
  appVersion: string | null;
  createdAt: Date | string;
  imageKeys: string[];
}

export interface BuiltPayload {
  /** The JSON object posted to the webhook. Niteshift prepends it to the task prompt. */
  body: Record<string, string | number | string[]>;
  items: FeedbackBuildPreviewItem[];
}

/** The one-line context in a row's block: every part is client-influenced, so all of it is cleaned. */
function whereLine(row: BuildRow): string {
  return [row.gameTitle, row.periodKey, row.screen, row.platform, row.appVersion]
    .filter((part): part is string => !!part)
    .map((part) => cleanUntrusted(part, 80).text.replace(/\s+/g, " "))
    .filter(Boolean)
    .join(" | ");
}

function block(index: number, row: BuildRow, cleaned: CleanedText, where: string): string {
  const sent = toIsoString(row.createdAt).slice(0, 10);
  // `id` and `sent` are server-made; everything a client supplied sits inside.
  return [
    `<${UNTRUSTED_TAG} index="${index}" id="${row.id}" sent="${sent}">`,
    where ? `where: ${where}` : null,
    "text:",
    cleaned.text,
    `</${UNTRUSTED_TAG}>`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/** Pure: the exact payload for these rows and this comment. */
export function buildFeedbackPayload(input: {
  buildId: string;
  comment: string;
  rows: BuildRow[];
  /** Stored image key to the URL the task can fetch. */
  imageUrl: (key: string) => string;
}): BuiltPayload {
  const items: FeedbackBuildPreviewItem[] = [];
  const blocks: string[] = [];
  // One line per image: which block it belongs to, then its URL. The URL is
  // made here from a validated key, so it is safe outside the fence; what the
  // image shows is user-supplied, and the automation prompt says so.
  const imageLines: string[] = [];
  input.rows.forEach((row, i) => {
    const cleaned = cleanUntrusted(row.body, FEEDBACK_MAX_LENGTH);
    const where = whereLine(row);
    // The context line is attacker-writable too (the screen, the version
    // header), so the same checks read it.
    const warnings = injectionWarnings({ ...cleaned, text: `${cleaned.text}\n${where}` });
    const images = row.imageKeys.filter(isFeedbackImageKey).map(input.imageUrl);
    for (const url of images) imageLines.push(`${i + 1}: ${url}`);
    // No check here can read a picture, so the operator has to.
    if (images.length > 0) {
      warnings.push(
        images.length === 1 ? "Has an image to look at" : `Has ${images.length} images to look at`,
      );
    }
    items.push({ id: row.id, text: cleaned.text, warnings, images });
    blocks.push(block(i + 1, row, cleaned, where));
  });
  return {
    items,
    body: {
      source: "highscore_feedback_build",
      buildId: input.buildId,
      operatorComment: input.comment,
      feedbackCount: input.rows.length,
      feedbackIds: input.rows.map((row) => row.id),
      feedback: blocks.join("\n\n"),
      ...(imageLines.length > 0 ? { feedbackImages: imageLines.join("\n") } : {}),
    },
  };
}

/** The payload as the admin reads it in the preview: the same fields, unescaped. */
export function payloadAsText(body: BuiltPayload["body"]): string {
  return [
    `operatorComment (your instruction, trusted):\n${body.operatorComment}`,
    `feedback (${body.feedbackCount}, untrusted data):\n${body.feedback}`,
    body.feedbackImages ? `feedbackImages (untrusted pictures):\n${body.feedbackImages}` : null,
  ]
    .filter((part) => part !== null)
    .join("\n\n");
}

// --- Reads ---------------------------------------------------------------------

/** The selected rows in the order asked, or null when any id no longer exists. */
async function loadRows(db: DbClient, ids: string[]): Promise<BuildRow[] | null> {
  const rows = await db
    .select({
      id: feedback.id,
      body: feedback.body,
      screen: feedback.screen,
      gameTitle: games.title,
      periodKey: feedback.periodKey,
      platform: feedback.platform,
      appVersion: feedback.appVersion,
      createdAt: feedback.createdAt,
      imageKeys: feedback.imageKeys,
    })
    .from(feedback)
    .leftJoin(games, eq(games.id, feedback.gameId))
    .where(inArray(feedback.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered = ids.map((id) => byId.get(id));
  return ordered.every((row) => row !== undefined) ? (ordered as BuildRow[]) : null;
}

const PREVIEW_BUILD_ID = "(assigned when sent)";

/** What a build of these rows would send. Stores and sends nothing. */
export async function previewFeedbackBuild(
  db: DbClient,
  input: BuildInput,
  imageUrl: (key: string) => string,
): Promise<FeedbackBuildPreviewResponse | null> {
  const rows = await loadRows(db, input.feedbackIds);
  if (!rows) return null;
  const built = buildFeedbackPayload({
    buildId: PREVIEW_BUILD_ID,
    comment: input.comment,
    rows,
    imageUrl,
  });
  return {
    configured: (await getFeedbackBuildConfig()) !== null,
    items: built.items,
    payload: payloadAsText(built.body),
  };
}

// --- Start -----------------------------------------------------------------------

const webhookResponseSchema = z.object({ taskIds: z.array(z.string()).optional() });

/** Niteshift task ids are opaque; only link one that looks like one. */
export function taskUrlFor(taskId: string | null): string | null {
  return taskId && /^[A-Za-z0-9_-]{6,80}$/.test(taskId)
    ? `https://niteshift.dev/t/${taskId}`
    : null;
}

type WebhookResult = { accepted: true; taskId: string | null } | { accepted: false };

async function fireBuildWebhook(
  config: FeedbackBuildConfig,
  body: BuiltPayload["body"],
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<WebhookResult> {
  try {
    const res = await fetcher(config.webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.webhookSecret}`,
      },
      body: JSON.stringify(body),
      // Never follow a redirect: the secret must not travel to another host.
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const parsed = webhookResponseSchema.safeParse(await res.json().catch(() => null));
      return { accepted: true, taskId: parsed.success ? (parsed.data.taskIds?.[0] ?? null) : null };
    }
    logger.warn("feedback build webhook non-2xx", {
      status: res.status,
      body: (await res.text().catch(() => "")).slice(0, 300),
    });
  } catch (error) {
    logger.warn("feedback build webhook threw", { error });
  }
  return { accepted: false };
}

export type StartFeedbackBuildResult =
  | { ok: true; buildId: string; taskUrl: string | null; count: number }
  | { ok: false; reason: "not_configured" | "missing_feedback" | "not_accepted" };

/**
 * Start a Niteshift task for these rows. The build is stored first and removed
 * again if Niteshift does not accept it, so a stored build always has a task
 * behind it. Rows still at `new` move to `planned`.
 */
export async function startFeedbackBuild(
  db: DbClient,
  adminUserId: string,
  input: BuildInput,
  deps: { imageUrl: (key: string) => string; fetcher?: typeof fetch; timeoutMs?: number },
): Promise<StartFeedbackBuildResult> {
  const config = await getFeedbackBuildConfig();
  if (!config) return { ok: false, reason: "not_configured" };
  const rows = await loadRows(db, input.feedbackIds);
  if (!rows) return { ok: false, reason: "missing_feedback" };

  const [build] = await db
    .insert(feedbackBuilds)
    .values({ createdBy: adminUserId, comment: input.comment })
    .returning({ id: feedbackBuilds.id });
  if (!build) throw new Error("feedback build insert returned no row");
  await db
    .insert(feedbackBuildItems)
    .values(rows.map((row) => ({ buildId: build.id, feedbackId: row.id })));

  const built = buildFeedbackPayload({
    buildId: build.id,
    comment: input.comment,
    rows,
    imageUrl: deps.imageUrl,
  });
  const result = await fireBuildWebhook(
    config,
    built.body,
    deps.fetcher ?? fetch,
    deps.timeoutMs ?? 8000,
  );
  if (!result.accepted) {
    await db.delete(feedbackBuilds).where(eq(feedbackBuilds.id, build.id));
    return { ok: false, reason: "not_accepted" };
  }

  // The task exists from here on. Say so before any more database work, and
  // never turn a bookkeeping failure into an error the operator would retry
  // (a retry starts a second task).
  logger.info("feedback build started", {
    buildId: build.id,
    adminUserId,
    feedbackIds: rows.map((row) => row.id),
    taskId: result.taskId,
    warned: built.items.filter((item) => item.warnings.length > 0).length,
  });
  try {
    await db
      .update(feedbackBuilds)
      .set({ taskId: result.taskId })
      .where(eq(feedbackBuilds.id, build.id));
    await db
      .update(feedback)
      .set({ status: "planned", updatedAt: new Date() })
      .where(
        and(
          inArray(
            feedback.id,
            rows.map((row) => row.id),
          ),
          eq(feedback.status, "new"),
        ),
      );
  } catch (error) {
    logger.error("feedback build started but its record was not updated", {
      buildId: build.id,
      taskId: result.taskId,
      error,
    });
  }
  return { ok: true, buildId: build.id, taskUrl: taskUrlFor(result.taskId), count: rows.length };
}

/** Builds each of these feedback rows was sent in, newest first. */
export async function loadBuildRefs(
  db: DbClient,
  feedbackIds: string[],
): Promise<Map<string, { id: string; taskUrl: string | null; createdAt: string }[]>> {
  const refs = new Map<string, { id: string; taskUrl: string | null; createdAt: string }[]>();
  if (feedbackIds.length === 0) return refs;
  const rows = await db
    .select({
      feedbackId: feedbackBuildItems.feedbackId,
      id: feedbackBuilds.id,
      taskId: feedbackBuilds.taskId,
      createdAt: feedbackBuilds.createdAt,
    })
    .from(feedbackBuildItems)
    .innerJoin(feedbackBuilds, eq(feedbackBuilds.id, feedbackBuildItems.buildId))
    .where(inArray(feedbackBuildItems.feedbackId, feedbackIds));
  const sorted = rows
    .map((row) => ({ ...row, createdAt: toIsoString(row.createdAt) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const row of sorted) {
    const list = refs.get(row.feedbackId) ?? [];
    list.push({ id: row.id, taskUrl: taskUrlFor(row.taskId), createdAt: row.createdAt });
    refs.set(row.feedbackId, list);
  }
  return refs;
}

export function resetFeedbackBuildConfigForTesting(): void {
  cached = null;
}
