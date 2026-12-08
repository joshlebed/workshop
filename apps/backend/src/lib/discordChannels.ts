// Which Discord channel an operator message goes to. One table, so "where
// does this ping land" is answered in one place.
//
//   alerts    #highscore-alerts: ops events that may need a code fix or an
//             operator action (alarms, reports, feedback, refused input).
//   usage     #highscore-usage: product activity the operator watches
//             (signups, friend requests, pokes, challenge links, the digest).
//   workshop  #workshop-admin: everything from the Workshop app.
//
// A message from a request the Workshop client made goes to `workshop`
// whatever its kind, so a Workshop signup or Workshop feedback stays out of
// the HighScore channels. A kind missing from the table goes to `alerts`:
// an unrouted message should be seen, not lost.
//
// Each channel is a webhook URL in config. A channel whose URL is unset falls
// back to the #workshop-admin webhook, so a stage with only the original
// webhook behaves exactly as it did before the split.

import type { WorkshopClient } from "@workshop/shared/constants";

export type DiscordChannel = "alerts" | "usage" | "workshop";

const KIND_CHANNELS: Record<string, DiscordChannel> = {
  // Ops: may need a fix or an operator action.
  "backend-alarm": "alerts",
  "vendor-alarm": "alerts",
  neon_quota: "alerts",
  discord_bot_health: "alerts",
  content_report: "alerts",
  user_blocked: "alerts",
  feedback: "alerts",
  feedback_build: "alerts",
  impersonation: "alerts",
  refresh_replay_revoked: "alerts",
  sessions_revoked: "alerts",
  direction_changed: "alerts",
  score_input_rejected: "alerts",

  // Product activity.
  signup: "usage",
  sign_in: "usage",
  account_deleted: "usage",
  parser_taught: "usage",
  score_spec_taught: "usage",
  daily_digest: "usage",
  friend_request: "usage",
  nudge: "usage",
  challenge_link_minted: "usage",
  challenge_link_opened: "usage",
  push_prompt: "usage",

  // Workshop only.
  ownership_transferred: "workshop",
  source_webhook: "workshop",
};

export function channelForKind(kind: string, client: WorkshopClient | null): DiscordChannel {
  if (client === "workshop") return "workshop";
  return KIND_CHANNELS[kind] ?? "alerts";
}

interface ChannelWebhooks {
  discordNotifyWebhookUrl: string;
  discordHighscoreAlertsWebhookUrl: string;
  discordHighscoreUsageWebhookUrl: string;
}

/** The webhook for a channel; empty when nothing is configured at all. */
export function webhookUrlForChannel(channel: DiscordChannel, config: ChannelWebhooks): string {
  const own =
    channel === "alerts"
      ? config.discordHighscoreAlertsWebhookUrl
      : channel === "usage"
        ? config.discordHighscoreUsageWebhookUrl
        : "";
  return own || config.discordNotifyWebhookUrl;
}

/** True when at least one webhook is set, so a ping could be delivered. */
export function anyDiscordWebhookConfigured(config: ChannelWebhooks): boolean {
  return !!(
    config.discordNotifyWebhookUrl ||
    config.discordHighscoreAlertsWebhookUrl ||
    config.discordHighscoreUsageWebhookUrl
  );
}
