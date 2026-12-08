import { describe, expect, it } from "vitest";
import {
  anyDiscordWebhookConfigured,
  channelForKind,
  webhookUrlForChannel,
} from "./discordChannels.js";

const all = {
  discordNotifyWebhookUrl: "https://discord.example/admin",
  discordHighscoreAlertsWebhookUrl: "https://discord.example/alerts",
  discordHighscoreUsageWebhookUrl: "https://discord.example/usage",
};
const adminOnly = {
  discordNotifyWebhookUrl: "https://discord.example/admin",
  discordHighscoreAlertsWebhookUrl: "",
  discordHighscoreUsageWebhookUrl: "",
};

describe("channelForKind", () => {
  it("sends ops events to alerts and product activity to usage", () => {
    expect(channelForKind("backend-alarm", null)).toBe("alerts");
    expect(channelForKind("content_report", "highscore")).toBe("alerts");
    expect(channelForKind("error_log", null)).toBe("alerts");
    expect(channelForKind("signup", "highscore")).toBe("alerts");
    expect(channelForKind("sign_in", "highscore")).toBe("usage");
    expect(channelForKind("nudge", "highscore")).toBe("usage");
    expect(channelForKind("daily_digest", null)).toBe("usage");
  });

  it("keeps anything a Workshop client did in the Workshop channel", () => {
    expect(channelForKind("signup", "workshop")).toBe("workshop");
    expect(channelForKind("feedback", "workshop")).toBe("workshop");
    expect(channelForKind("ownership_transferred", null)).toBe("workshop");
  });

  it("sends a kind nobody routed to alerts, where it will be seen", () => {
    expect(channelForKind("something_new", "highscore")).toBe("alerts");
    expect(channelForKind("generic", null)).toBe("alerts");
  });
});

describe("webhookUrlForChannel", () => {
  it("picks each channel's own webhook", () => {
    expect(webhookUrlForChannel("alerts", all)).toBe("https://discord.example/alerts");
    expect(webhookUrlForChannel("usage", all)).toBe("https://discord.example/usage");
    expect(webhookUrlForChannel("workshop", all)).toBe("https://discord.example/admin");
  });

  it("falls back to the original webhook when a channel has none", () => {
    expect(webhookUrlForChannel("alerts", adminOnly)).toBe("https://discord.example/admin");
    expect(webhookUrlForChannel("usage", adminOnly)).toBe("https://discord.example/admin");
  });

  it("knows when nothing is configured", () => {
    const none = { ...adminOnly, discordNotifyWebhookUrl: "" };
    expect(webhookUrlForChannel("alerts", none)).toBe("");
    expect(anyDiscordWebhookConfigured(none)).toBe(false);
    expect(anyDiscordWebhookConfigured({ ...none, discordHighscoreUsageWebhookUrl: "x" })).toBe(
      true,
    );
  });
});
