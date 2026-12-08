import { describe, expect, it } from "vitest";
import {
  buildChallengeLinkMintedNotification,
  buildChallengeLinkOpenedNotification,
  buildContentReportNotification,
  buildDirectionChangedNotification,
  buildFeedbackBuildNotification,
  buildFeedbackNotification,
  buildFriendRequestNotification,
  buildNudgeNotification,
  buildOwnershipTransferredNotification,
  buildParserTaughtNotification,
  buildPushPromptNotification,
  buildRefreshReplayRevokedNotification,
  buildScoreInputRejectedNotification,
  buildScoreSpecTaughtNotification,
  buildSessionsRevokedNotification,
  buildSourceWebhookNotification,
  buildUserBlockedNotification,
  quoteUserText,
} from "./opsNotifications.js";

describe("ops notification builders", () => {
  it("content report carries the target id, a trimmed snapshot and the runbook", () => {
    const n = buildContentReportNotification("Josh", "Troll", "t-id", "score", "abusive", "a\n b");
    expect(n.kind).toBe("content_report");
    expect(n.content).toContain("Josh reported Troll (a score post, abusive)");
    expect(n.content).toContain('"a b"');
    expect(n.content).toContain("target id t-id");
    expect(n.content).toContain("moderation-runbook");
    expect(
      buildContentReportNotification("A", "B", "id", "profile", "spam", null).content,
    ).toContain("their profile");
  });

  it("feedback quotes the text on one line with where it came from and the admin link", () => {
    expect(
      buildFeedbackNotification("Josh", {
        body: "Love it.\n\nMore games  please",
        screen: "/games/[id]",
        gameTitle: "Wordle",
        periodKey: "2026-12-06",
        adminUrl: "https://highscore.live/admin?tab=feedback",
      }),
    ).toEqual({
      content:
        "💬 feedback — Josh (Wordle · 2026-12-06 · /games/[id])\n> Love it. More games please\n<https://highscore.live/admin?tab=feedback>",
      kind: "feedback",
    });
    const bare = buildFeedbackNotification("Josh", {
      body: "hi",
      screen: null,
      gameTitle: null,
      periodKey: null,
      adminUrl: "u",
    });
    expect(bare.content).toBe("💬 feedback — Josh\n> hi\n<u>");
    // Images are counted, never posted: they are opened from the dashboard.
    const withImages = buildFeedbackNotification("Josh", {
      body: "hi",
      screen: "/",
      gameTitle: null,
      periodKey: null,
      imageCount: 2,
      adminUrl: "u",
    });
    expect(withImages.content).toBe("💬 feedback — Josh (/ · 2 images)\n> hi\n<u>");
  });

  it("feedback cannot ping the channel or run past Discord's limit", () => {
    const n = buildFeedbackNotification("@everyone", {
      body: `@everyone <@&123> ${"x".repeat(3000)}`,
      screen: "@here",
      gameTitle: null,
      periodKey: null,
      adminUrl: "u",
    });
    expect(n.content).not.toMatch(/@(everyone|here|&)/);
    expect(n.content.length).toBeLessThan(1000);
    expect(quoteUserText("a".repeat(10), 5)).toBe("aaaa…");
    expect(quoteUserText("  a\n\tb  ", 50)).toBe("a b");
    // Invisible characters (here: a zero-width space and "tag" letters) never
    // reach the channel, where agents read too.
    expect(quoteUserText(`dark${String.fromCodePoint(0x200b, 0xe0049, 0xe0067)} mode`, 50)).toBe(
      "dark mode",
    );
  });

  it("feedback build names who sent how many, and links the task when there is one", () => {
    expect(
      buildFeedbackBuildNotification("Josh", {
        count: 3,
        taskUrl: "https://niteshift.dev/t/task_int_abc123",
      }),
    ).toEqual({
      content:
        "🛠️ feedback build — Josh sent 3 feedback items to a Niteshift task: <https://niteshift.dev/t/task_int_abc123>",
      kind: "feedback_build",
    });
    expect(buildFeedbackBuildNotification("Josh", { count: 1, taskUrl: null }).content).toBe(
      "🛠️ feedback build — Josh sent 1 feedback item to a Niteshift task",
    );
  });

  it("user blocked names both sides and the blocked id", () => {
    expect(buildUserBlockedNotification("Josh", "Troll", "t-id")).toEqual({
      content: "⛔ user blocked — Josh blocked Troll · blocked id t-id",
      kind: "user_blocked",
    });
  });

  it("score spec taught (first teach)", () => {
    expect(
      buildScoreSpecTaughtNotification("Josh", "Squardle", {
        replacedExisting: false,
        scoreDirection: "asc",
        hasSummarySpec: true,
      }),
    ).toEqual({
      content: '🧑‍🏫 score spec taught — Josh taught "Squardle" (lower is better, with recap trim)',
      kind: "score_spec_taught",
    });
  });

  it("score spec re-taught (replacing an existing config)", () => {
    expect(
      buildScoreSpecTaughtNotification("Alex", "Squardle", {
        replacedExisting: true,
        scoreDirection: "desc",
        hasSummarySpec: false,
      }),
    ).toEqual({
      content: '🧑‍🏫 score spec re-taught — Alex re-taught "Squardle" (higher is better)',
      kind: "score_spec_taught",
    });
  });

  it("builds the refresh-replay notification", () => {
    expect(buildRefreshReplayRevokedNotification("Josh", "ios")).toEqual({
      content:
        "🚩 refresh replay — Josh's device session was revoked from ios (an already-rotated refresh token was presented again); they'll be asked to sign in",
      kind: "refresh_replay_revoked",
    });
    expect(buildRefreshReplayRevokedNotification("Josh", null).content).toContain(
      "was revoked (an already-rotated",
    );
  });

  it("sessions revoked", () => {
    expect(buildSessionsRevokedNotification("Josh")).toEqual({
      content: "🔒 all sessions signed out — Josh signed out of every device",
      kind: "sessions_revoked",
    });
  });

  it("ownership transferred", () => {
    expect(buildOwnershipTransferredNotification("Geo games", "Josh", "Alex")).toEqual({
      content: '👑 ownership transferred — "Geo games" Josh → Alex',
      kind: "ownership_transferred",
    });
  });

  it("source webhook", () => {
    expect(buildSourceWebhookNotification("abc12345", "rss", 3)).toEqual({
      content: '📡 source webhook — "rss" fired (slug abc12345, +3 items)',
      kind: "source_webhook",
    });
  });
});

describe("teach v2 notifications", () => {
  const base = {
    gameTitle: "Krillion",
    version: 3,
    example: "Krillion #81 🦐 415 🦑🏮🫧 → 415",
    rowsNewlyRead: 0,
    rowsChanged: 0,
    direction: null,
  } as const;

  it("names who taught which game, the new version, and the example", () => {
    const n = buildParserTaughtNotification("Josh", { ...base, kind: "reteach" });
    expect(n.kind).toBe("parser_taught");
    expect(n.content).toBe(
      '🧑‍🏫 parser re-taught — Josh re-taught "Krillion" → v3\n> Krillion #81 🦐 415 🦑🏮🫧 → 415',
    );
  });

  it("says first teach, direction and how many rows it read", () => {
    const n = buildParserTaughtNotification("Josh", {
      ...base,
      kind: "first",
      version: 1,
      direction: "desc",
      rowsNewlyRead: 4,
    });
    expect(n.content).toContain(
      'Josh taught "Krillion" → v1 (higher is better, 4 unread now read)',
    );
  });

  it("marks a switch after a second user agreed", () => {
    const n = buildParserTaughtNotification("Dag", { ...base, kind: "switch", rowsChanged: 2 });
    expect(n.content).toContain('Dag switched "Krillion" → v3 (2 re-read)');
  });

  it("announces a direction change", () => {
    const n = buildDirectionChangedNotification("Josh", {
      gameTitle: "Krillion",
      from: "desc",
      to: "asc",
    });
    expect(n).toEqual({
      kind: "direction_changed",
      content:
        '↕️ score direction changed — Josh set "Krillion" to lower is better (was higher is better)',
    });
  });
});

describe("usage and refused-input notifications", () => {
  it("names both sides of a friend request", () => {
    expect(buildFriendRequestNotification("Ana", "Ben")).toEqual({
      content: "🤝 friend request — Ana asked Ben",
      kind: "friend_request",
    });
  });

  it("tells a poke from a challenge and says whether a push went out", () => {
    expect(
      buildNudgeNotification("Ana", "Ben", { kind: "poke", gameTitle: "Wordle", pushed: true }),
    ).toEqual({ content: '👉 poke — Ana → Ben on "Wordle" (push sent)', kind: "nudge" });
    expect(
      buildNudgeNotification("Ana", "Ben", {
        kind: "challenge",
        gameTitle: "Wordle",
        pushed: false,
      }).content,
    ).toBe('⚔️ challenge — Ana → Ben on "Wordle" (inbox only)');
  });

  it("describes a challenge link made and opened", () => {
    expect(buildChallengeLinkMintedNotification("Ana", "Wordle")).toEqual({
      content: '🔗 challenge link made — Ana for "Wordle"',
      kind: "challenge_link_minted",
    });
    expect(buildChallengeLinkOpenedNotification("Ana", "Wordle", null).content).toBe(
      `👀 challenge link opened — Ana's "Wordle" link, by someone signed out`,
    );
    expect(
      buildChallengeLinkOpenedNotification("Ana", "Wordle", { label: "Ben", relation: "stranger" }),
    ).toEqual({
      content: `👀 challenge link opened — Ana's "Wordle" link, by Ben (not a friend yet)`,
      kind: "challenge_link_opened",
    });
  });

  it("puts a push prompt step in words", () => {
    expect(buildPushPromptNotification("Ana", "declined", "post_score")).toEqual({
      content:
        "🔔 push prompt — Ana said not now to the notification prompt (asked by: post_score)",
      kind: "push_prompt",
    });
  });

  it("quotes refused score text and breaks mentions in it", () => {
    const { content, kind } = buildScoreInputRejectedNotification("Ana", {
      reason: "url_only",
      gameTitle: "Wordle",
      raw: "@everyone https://example.com\nline two",
    });
    expect(kind).toBe("score_input_rejected");
    expect(content).toContain('🚫 score refused — Ana on "Wordle" (url_only)');
    expect(content).not.toContain("@everyone");
    expect(content.split("\n")).toHaveLength(2);
  });
});
