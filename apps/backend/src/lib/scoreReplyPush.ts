import { sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { sendExpoPushMessages } from "./expoPush.js";
import { logger } from "./logger.js";
import { scoreReplyNotifications } from "./scoreComments.js";
import { executeRows } from "./sql.js";

interface ReplyDevice {
  recipient_id: string;
  expo_push_token: string;
  display_name: string | null;
  title: string;
  game_id: string;
  period_key: string;
  score_user_id: string;
}

// Never put reply text (even an untagged spoiler) on the lock screen or in logs.
export async function sendScoreReplyPush(commentId: string): Promise<void> {
  try {
    const devices = await executeRows<ReplyDevice>(
      getDb(),
      sql`SELECT r.recipient_id, t.expo_push_token, u.display_name, g.title,
          r.game_id, r.period_key, r.score_user_id
        FROM (${scoreReplyNotifications({ commentId })}) r
        JOIN push_tokens t ON t.user_id = r.recipient_id
        JOIN users u ON u.id = r.author_id
        JOIN games g ON g.id = r.game_id`,
    );
    if (!devices.length) return;
    await sendExpoPushMessages(
      devices.map((r) => ({
        recipientId: r.recipient_id,
        to: r.expo_push_token,
        title: `${r.display_name || "A friend"} replied in ${r.title}`,
        body: "Open the conversation",
        sound: "default",
        data: {
          kind: "score_reply",
          gameId: r.game_id,
          periodKey: r.period_key,
          ownerId: r.score_user_id,
          url: `highscore:///games/${r.game_id}?date=${encodeURIComponent(r.period_key)}&replies=${r.score_user_id}`,
        },
      })),
      { category: "score_reply", timeoutMs: 3000 },
    );
  } catch (error) {
    // The reply is already committed. Delivery must never turn it into a failed post.
    logger.error("score reply push failed", { error, commentId });
  }
}
