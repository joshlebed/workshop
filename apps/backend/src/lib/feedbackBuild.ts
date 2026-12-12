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

import { createHash } from "node:crypto";
import {
  FEEDBACK_BUILD_COMMENT_MAX,
  FEEDBACK_BUILD_CONFIRM_WORD,
  FEEDBACK_BUILD_DISPATCH_STATUSES,
  FEEDBACK_BUILD_MAX_ITEMS,
  FEEDBACK_BUILD_REQUEST_KEY_MAX,
  FEEDBACK_BUILD_REQUEST_KEY_MIN,
  FEEDBACK_MAX_LENGTH,
  type FeedbackBuildDispatchStatus,
  type FeedbackBuildPreviewItem,
  type FeedbackBuildPreviewResponse,
} from "@workshop/shared/feedback";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  feedback,
  feedbackBuildItems,
  feedbackBuilds,
  feedbackIssueReports,
  feedbackIssues,
  feedbackIssueTasks,
  games,
} from "../db/schema.js";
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
  issueId: z.string().uuid().optional(),
  intent: z.enum(["investigate", "fix"]).optional(),
  comment: commentSchema,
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
function linkedReports(db: DbClient, issueId: string, ids: string[]) {
  return db
    .select({ id: feedbackIssueReports.feedbackId })
    .from(feedbackIssueReports)
    .where(
      and(eq(feedbackIssueReports.issueId, issueId), inArray(feedbackIssueReports.feedbackId, ids)),
    );
}

function instructions(input: BuildInput) {
  return input.intent === "investigate"
    ? `Investigate only. Report findings without changing code or opening a PR.\n${input.comment}`
    : input.comment;
}

export async function previewFeedbackBuild(
  db: DbClient,
  input: BuildInput,
  imageUrl: (key: string) => string,
): Promise<FeedbackBuildPreviewResponse | null> {
  if (
    input.issueId &&
    (await linkedReports(db, input.issueId, input.feedbackIds)).length !== input.feedbackIds.length
  )
    return null;
  const rows = await loadRows(db, input.feedbackIds);
  if (!rows) return null;
  const built = buildFeedbackPayload({
    buildId: PREVIEW_BUILD_ID,
    comment: instructions(input),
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
//
// IDEMPOTENCY. A build starts a privileged task, so a second one by accident
// (a double tap, a retry after a timeout, a second preview of the same rows)
// is the failure to design against, and an accepted build silently forgotten
// is the other. So:
//
//   - The build is stored `pending`, with its items, before the webhook call,
//     and is never deleted afterwards: it ends `accepted`, `unknown` or
//     `rejected` (`FEEDBACK_BUILD_DISPATCH_STATUSES`). A server that dies with
//     the call out leaves it `pending`, which blocks like `unknown`.
//   - The client sends one `requestKey` per reviewed preview. The same key
//     again answers from the row: `accepted` replays the stored result with no
//     call, `pending` / `unknown` refuse, `rejected` is sent again (Niteshift
//     provably started nothing). A key reused for other rows, another
//     instruction or another admin is refused.
//   - A fresh key (or none: older clients) is refused while any build of one of
//     the same rows is `pending` or `unknown`: an operator must check
//     niteshift.dev and resolve it first. The check and the insert run under
//     one advisory lock, so two sends at once cannot both pass it.
//   - Only a 2xx that names a task is `accepted`. A timeout, a dropped
//     connection, a 5xx, a redirect or a 2xx naming no task is `unknown`;
//     nothing here retries on its own. Only a 4xx or a connection that was
//     never made is `rejected`.
//   - Rows move `new` → `planned` for an accepted build only.

const requestKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/, "bad request key")
  .min(FEEDBACK_BUILD_REQUEST_KEY_MIN)
  .max(FEEDBACK_BUILD_REQUEST_KEY_MAX);

export const feedbackBuildStartSchema = feedbackBuildPreviewSchema.extend({
  confirm: z.literal(FEEDBACK_BUILD_CONFIRM_WORD),
  requestKey: requestKeySchema.optional(),
});

type StartInput = z.infer<typeof feedbackBuildStartSchema>;

/** Most task ids kept from one answer, and the longest kept. */
const MAX_TASK_IDS = 20;
const MAX_TASK_ID_LENGTH = 200;

const webhookResponseSchema = z.object({ taskIds: z.array(z.unknown()).optional() });

/** Niteshift task ids are opaque; only link one that looks like one. */
export function taskUrlFor(taskId: string | null): string | null {
  return taskId && /^[A-Za-z0-9_-]{6,80}$/.test(taskId)
    ? `https://niteshift.dev/t/${taskId}`
    : null;
}

/** Every id Niteshift named, as stored: non-empty strings, capped. */
export function taskIdsFromAnswer(json: unknown): string[] {
  const parsed = webhookResponseSchema.safeParse(json);
  if (!parsed.success) return [];
  const ids: string[] = [];
  for (const raw of parsed.data.taskIds ?? []) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id || id.length > MAX_TASK_ID_LENGTH || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= MAX_TASK_IDS) break;
  }
  return ids;
}

/** Errors that prove the request never reached Niteshift. */
const NOT_DELIVERED_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function neverDelivered(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && NOT_DELIVERED_CODES.has(code)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export type WebhookOutcome =
  | { status: "accepted"; taskIds: string[] }
  | { status: "unknown"; why: string; httpStatus?: number }
  | { status: "rejected"; why: string; httpStatus?: number };

/** One call, no retry. Classifies the answer; never throws. */
export async function fireBuildWebhook(
  config: FeedbackBuildConfig,
  body: BuiltPayload["body"],
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<WebhookOutcome> {
  let res: Response;
  try {
    res = await fetcher(config.webhookUrl, {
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
  } catch (error) {
    if (neverDelivered(error)) {
      logger.warn("feedback build webhook not delivered", { error });
      return { status: "rejected", why: "not_delivered" };
    }
    // A timeout or a connection dropped mid-call: Niteshift may have the task.
    logger.warn("feedback build webhook threw", { error });
    return { status: "unknown", why: "no_answer" };
  }
  if (res.ok) {
    const taskIds = taskIdsFromAnswer(await res.json().catch(() => null));
    if (taskIds.length > 0) return { status: "accepted", taskIds };
    logger.warn("feedback build webhook 2xx without a task id", { status: res.status });
    return { status: "unknown", why: "no_task_id", httpStatus: res.status };
  }
  logger.warn("feedback build webhook non-2xx", {
    status: res.status,
    body: (await res.text().catch(() => "")).slice(0, 300),
  });
  // A 4xx is Niteshift refusing the request; a 5xx (or a 3xx, which fetch only
  // hands back on an opaque redirect) may have come after the task was made.
  return res.status >= 400 && res.status < 500
    ? { status: "rejected", why: "refused", httpStatus: res.status }
    : { status: "unknown", why: "server_error", httpStatus: res.status };
}

export type StartFeedbackBuildResult =
  | {
      ok: true;
      buildId: string;
      taskUrl: string | null;
      taskUrls: string[];
      count: number;
      /** A repeat of an accepted request: nothing was sent. */
      replayed: boolean;
    }
  | { ok: false; reason: "not_configured" | "missing_feedback" | "request_key_mismatch" }
  | {
      ok: false;
      /**
       * `not_accepted`: Niteshift provably started nothing; retry is safe.
       * `outcome_unknown`: this send may have started a task.
       * `in_progress`: this key's send is still out.
       * `unresolved`: this key's build, or another build of some of these rows,
       * is pending or uncertain; nothing was sent.
       */
      reason: "not_accepted" | "outcome_unknown" | "in_progress" | "unresolved";
      buildId: string;
    };

/** One advisory lock serializes every build's reserve step. */
const BUILD_LOCK = "feedback_builds.dispatch";

type Reservation =
  | { kind: "send"; buildId: string }
  | { kind: "replay"; buildId: string; taskIds: string[] }
  | { kind: "refuse"; reason: "in_progress" | "unresolved"; buildId: string }
  | { kind: "mismatch" }
  | { kind: "unlinked" };

function sameSet(a: string[], b: string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
}

/** Stored task ids, falling back to the single legacy column. */
function storedTaskIds(row: { taskIds: string[] | null; taskId: string | null }): string[] {
  if (row.taskIds && row.taskIds.length > 0) return row.taskIds;
  return row.taskId ? [row.taskId] : [];
}

/**
 * Decide, under the lock, whether this request sends, replays or is refused,
 * and store the `pending` build (with its items) when it sends.
 */
async function reserveBuild(
  db: DbClient,
  adminUserId: string,
  input: StartInput,
  feedbackIds: string[],
  payloadDigest: string,
): Promise<Reservation> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${BUILD_LOCK}))`);

    if (
      input.issueId &&
      (await linkedReports(tx, input.issueId, feedbackIds).for("share")).length !==
        feedbackIds.length
    )
      return { kind: "unlinked" };
    let reuseId: string | null = null;
    if (input.requestKey) {
      const [existing] = await tx
        .select({
          id: feedbackBuilds.id,
          createdBy: feedbackBuilds.createdBy,
          issueId: feedbackBuilds.issueId,
          intent: feedbackBuilds.intent,
          comment: feedbackBuilds.comment,
          taskId: feedbackBuilds.taskId,
          taskIds: feedbackBuilds.taskIds,
          dispatchStatus: feedbackBuilds.dispatchStatus,
        })
        .from(feedbackBuilds)
        .where(eq(feedbackBuilds.requestKey, input.requestKey));
      if (existing) {
        const items = await tx
          .select({ feedbackId: feedbackBuildItems.feedbackId })
          .from(feedbackBuildItems)
          .where(eq(feedbackBuildItems.buildId, existing.id));
        const matches =
          existing.createdBy === adminUserId &&
          existing.comment === input.comment &&
          existing.issueId === (input.issueId ?? null) &&
          existing.intent === (input.intent ?? "fix") &&
          sameSet(
            items.map((item) => item.feedbackId),
            feedbackIds,
          );
        if (!matches) return { kind: "mismatch" };
        switch (existing.dispatchStatus) {
          case "accepted":
            return { kind: "replay", buildId: existing.id, taskIds: storedTaskIds(existing) };
          case "pending":
            return { kind: "refuse", reason: "in_progress", buildId: existing.id };
          case "rejected":
            reuseId = existing.id;
            break;
          default:
            return { kind: "refuse", reason: "unresolved", buildId: existing.id };
        }
      }
    }

    // Any build of one of these rows that may have started a task blocks a new send.
    const blocking = await tx
      .select({ id: feedbackBuilds.id })
      .from(feedbackBuilds)
      .innerJoin(feedbackBuildItems, eq(feedbackBuildItems.buildId, feedbackBuilds.id))
      .where(
        and(
          inArray(feedbackBuildItems.feedbackId, feedbackIds),
          inArray(feedbackBuilds.dispatchStatus, ["pending", "unknown"]),
          reuseId ? ne(feedbackBuilds.id, reuseId) : undefined,
        ),
      )
      .orderBy(desc(feedbackBuilds.createdAt))
      .limit(1);
    if (blocking[0]) return { kind: "refuse", reason: "unresolved", buildId: blocking[0].id };

    if (reuseId) {
      await tx
        .update(feedbackBuilds)
        .set({ dispatchStatus: "pending" })
        .where(and(eq(feedbackBuilds.id, reuseId), eq(feedbackBuilds.dispatchStatus, "rejected")));
      return { kind: "send", buildId: reuseId };
    }

    const [build] = await tx
      .insert(feedbackBuilds)
      .values({
        createdBy: adminUserId,
        comment: input.comment,
        requestKey: input.requestKey ?? null,
        payloadDigest,
        issueId: input.issueId,
        intent: input.intent ?? "fix",
        dispatchStatus: "pending",
      })
      .returning({ id: feedbackBuilds.id });
    if (!build) throw new Error("feedback build insert returned no row");
    await tx
      .insert(feedbackBuildItems)
      .values(feedbackIds.map((feedbackId) => ({ buildId: build.id, feedbackId })));
    return { kind: "send", buildId: build.id };
  });
}

function linkable(taskIds: string[]): string[] {
  return taskIds.map(taskUrlFor).filter((url): url is string => url !== null);
}

/**
 * Send these rows to Niteshift, at most once per request key (see IDEMPOTENCY
 * above). Rows still at `new` move to `planned` when Niteshift accepts.
 */
export async function startFeedbackBuild(
  db: DbClient,
  adminUserId: string,
  input: StartInput,
  deps: { imageUrl: (key: string) => string; fetcher?: typeof fetch; timeoutMs?: number },
): Promise<StartFeedbackBuildResult> {
  const config = await getFeedbackBuildConfig();
  if (!config) return { ok: false, reason: "not_configured" };
  const rows = await loadRows(db, input.feedbackIds);
  if (!rows) return { ok: false, reason: "missing_feedback" };
  const feedbackIds = rows.map((row) => row.id);

  // Hash the exact reviewed content before dispatch, excluding the generated build ID.
  const payload = buildFeedbackPayload({
    buildId: PREVIEW_BUILD_ID,
    comment: instructions(input),
    rows,
    imageUrl: deps.imageUrl,
  });
  const digest = createHash("sha256").update(payloadAsText(payload.body)).digest("hex");
  const reservation = await reserveBuild(db, adminUserId, input, feedbackIds, digest);
  if (reservation.kind === "unlinked") return { ok: false, reason: "missing_feedback" };
  if (reservation.kind === "mismatch") return { ok: false, reason: "request_key_mismatch" };
  if (reservation.kind === "refuse") {
    logger.info("feedback build refused: earlier build unresolved", {
      buildId: reservation.buildId,
      reason: reservation.reason,
      adminUserId,
    });
    return { ok: false, reason: reservation.reason, buildId: reservation.buildId };
  }
  if (reservation.kind === "replay") {
    logger.info("feedback build replayed", { buildId: reservation.buildId, adminUserId });
    return {
      ok: true,
      buildId: reservation.buildId,
      taskUrl: taskUrlFor(reservation.taskIds[0] ?? null),
      taskUrls: linkable(reservation.taskIds),
      count: rows.length,
      replayed: true,
    };
  }

  const buildId = reservation.buildId;
  const built = { ...payload, body: { ...payload.body, buildId } };
  const outcome = await fireBuildWebhook(
    config,
    built.body,
    deps.fetcher ?? fetch,
    deps.timeoutMs ?? 8000,
  );

  if (outcome.status !== "accepted") {
    logger.warn(
      outcome.status === "unknown"
        ? "feedback build outcome unknown"
        : "feedback build rejected by niteshift",
      { buildId, adminUserId, why: outcome.why, httpStatus: outcome.httpStatus },
    );
    try {
      await db
        .update(feedbackBuilds)
        .set({ dispatchStatus: outcome.status })
        .where(and(eq(feedbackBuilds.id, buildId), eq(feedbackBuilds.dispatchStatus, "pending")));
    } catch (error) {
      // Left `pending`, which blocks like `unknown`: safe either way.
      logger.error("feedback build outcome not recorded", { buildId, error });
    }
    return {
      ok: false,
      reason: outcome.status === "unknown" ? "outcome_unknown" : "not_accepted",
      buildId,
    };
  }

  // The task exists from here on. Say so before any more database work, and
  // never turn a bookkeeping failure into an error the operator would retry.
  const taskId = outcome.taskIds[0] ?? null;
  logger.info("feedback build started", {
    buildId,
    adminUserId,
    feedbackIds,
    taskId,
    taskIds: outcome.taskIds,
    warned: built.items.filter((item) => item.warnings.length > 0).length,
  });
  try {
    await db.transaction(async (tx) => {
      const issueId = input.issueId;
      if (issueId) {
        await tx
          .update(feedbackIssues)
          .set({ updatedAt: new Date(), revision: sql`revision+1` })
          .where(eq(feedbackIssues.id, issueId));
        await tx
          .insert(feedbackIssueTasks)
          .values(
            outcome.taskIds.map((taskId) => ({
              issueId,
              taskId,
              intent: input.intent ?? "fix",
              stage: "working",
            })),
          )
          .onConflictDoNothing();
      }
      await tx
        .update(feedbackBuilds)
        .set({ taskId, taskIds: outcome.taskIds, dispatchStatus: "accepted" })
        .where(eq(feedbackBuilds.id, buildId));
      await tx
        .update(feedback)
        .set({ status: "planned", updatedAt: new Date() })
        .where(and(inArray(feedback.id, feedbackIds), eq(feedback.status, "new")));
    });
  } catch (error) {
    // The build stays `pending`, so nothing can send these rows again until
    // an operator resolves it; the task ids are in the log line above.
    logger.error("feedback build started but its record was not updated", {
      buildId,
      taskIds: outcome.taskIds,
      error,
    });
  }
  return {
    ok: true,
    buildId,
    taskUrl: taskUrlFor(taskId),
    taskUrls: linkable(outcome.taskIds),
    count: rows.length,
    replayed: false,
  };
}

interface BuildRef {
  id: string;
  taskUrl: string | null;
  createdAt: string;
  dispatchStatus: FeedbackBuildDispatchStatus;
}

/**
 * Builds each of these feedback rows was sent in, newest first. A `rejected`
 * build started nothing and is left out; `pending` and `unknown` ones are
 * listed (they may have started a task) with their status.
 */
export async function loadBuildRefs(
  db: DbClient,
  feedbackIds: string[],
): Promise<Map<string, BuildRef[]>> {
  const refs = new Map<string, BuildRef[]>();
  if (feedbackIds.length === 0) return refs;
  const rows = await db
    .select({
      feedbackId: feedbackBuildItems.feedbackId,
      id: feedbackBuilds.id,
      taskId: feedbackBuilds.taskId,
      taskIds: feedbackBuilds.taskIds,
      dispatchStatus: feedbackBuilds.dispatchStatus,
      createdAt: feedbackBuilds.createdAt,
    })
    .from(feedbackBuildItems)
    .innerJoin(feedbackBuilds, eq(feedbackBuilds.id, feedbackBuildItems.buildId))
    .where(
      and(
        inArray(feedbackBuildItems.feedbackId, feedbackIds),
        ne(feedbackBuilds.dispatchStatus, "rejected"),
      ),
    );
  const sorted = rows
    .map((row) => ({ ...row, createdAt: toIsoString(row.createdAt) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const row of sorted) {
    const list = refs.get(row.feedbackId) ?? [];
    list.push({
      id: row.id,
      taskUrl: taskUrlFor(storedTaskIds(row)[0] ?? null),
      createdAt: row.createdAt,
      dispatchStatus: asDispatchStatus(row.dispatchStatus),
    });
    refs.set(row.feedbackId, list);
  }
  return refs;
}

function asDispatchStatus(value: string): FeedbackBuildDispatchStatus {
  return (FEEDBACK_BUILD_DISPATCH_STATUSES as readonly string[]).includes(value)
    ? (value as FeedbackBuildDispatchStatus)
    : "unknown";
}

export function resetFeedbackBuildConfigForTesting(): void {
  cached = null;
}
