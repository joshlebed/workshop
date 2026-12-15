import {
  api,
  deleteScratchUsers,
  expect,
  mintScratchUser,
  type ScratchUser,
  signIn,
  test,
} from "./support";

// The stale-overwrite incident, in the browser against the real backend: a
// 770 post is stored but its response is lost, the player corrects it to 790
// on another device, then taps Retry on the first device. The retry must not
// replace 790; the player sees why, the board shows 790, and Review reposts
// 770 deliberately on top of it.
// A catalog game with a deterministic parser ("Final score: N").
const GAME_URL = "https://maptap.gg";
const share = (score: number) =>
  `www.maptap.gg Dec 14\n100🎯 95🏆 94🏅 52😔 77😂\nFinal score: ${score}`;

test("a stale Retry cannot replace a newer correction; Review reapplies it on purpose", async ({
  page,
}) => {
  const users: ScratchUser[] = [];
  try {
    const player = await mintScratchUser("Conflict", "highscore");
    users.push(player);
    const { game } = await api<{ game: { id: string; title: string } }>(
      player,
      "POST",
      "/v1/games",
      { url: GAME_URL },
    );
    const today = "2026-12-14";
    await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));

    // The first PUT is stored, but the browser is told 503.
    const sent: { expectedUpdatedAt: string | null | undefined; status: number }[] = [];
    await page.route(`**/v1/games/${game.id}/scores`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const body = route.request().postDataJSON() as { expectedUpdatedAt?: string | null };
      const real = await route.fetch();
      sent.push({ expectedUpdatedAt: body.expectedUpdatedAt, status: real.status() });
      if (sent.length > 1) return route.fulfill({ response: real });
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "e2e: response dropped" }),
      });
    });

    await signIn(page, player);
    await page.goto(`/games/${game.id}?date=${today}`);
    const input = page.getByTestId("game-board-paste-input");
    await expect(input).toBeVisible();
    await input.fill(share(770));
    await page.getByTestId("game-board-paste-submit").click();
    const failure = page.getByTestId("toast-danger").filter({ hasText: "Couldn't save" });
    await expect(failure).toBeVisible();
    // The board had no score of the player's: a create-only post.
    expect(sent).toEqual([{ expectedUpdatedAt: null, status: 200 }]);

    // Another device corrects it to 790 (based on the stored 770).
    const stored = await api<{ entries: { userId: string; updatedAt: string | null }[] }>(
      player,
      "GET",
      `/v1/games/${game.id}/leaderboard?period=${today}`,
    );
    const seen = stored.entries.find((e) => e.userId === player.user.id)?.updatedAt;
    expect(seen).toBeTruthy();
    const corrected = await api<{ score: { updatedAt: string } }>(
      player,
      "PUT",
      `/v1/games/${game.id}/scores`,
      { periodKey: today, scoreRaw: share(790), expectedUpdatedAt: seen },
    );
    const revision790 = corrected.score.updatedAt;
    expect(revision790).toBeTruthy();
    expect(revision790).not.toBe(seen);

    // The stale Retry is refused with a final message, and the board refetches 790.
    await failure.getByRole("button", { name: "Retry" }).click();
    const conflict = page.getByTestId("toast-danger").filter({ hasText: "changed somewhere else" });
    await expect(conflict).toBeVisible();
    await expect(conflict.getByRole("button", { name: "Retry" })).toHaveCount(0);
    expect(sent[1]).toEqual({ expectedUpdatedAt: null, status: 409 });
    const value = page.getByTestId(`game-board-value-${player.user.id}`);
    await expect(value).toContainText("790");
    // Nothing retried on its own, and the server still has 790.
    expect(sent).toHaveLength(2);
    const after409 = await api<{ entries: { userId: string; scoreRaw: string | null }[] }>(
      player,
      "GET",
      `/v1/games/${game.id}/leaderboard?period=${today}`,
    );
    expect(after409.entries.find((e) => e.userId === player.user.id)?.scoreRaw).toBe(share(790));

    // Review reopens the refused 770 over the 790; posting it is a deliberate edit.
    await conflict.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("game-board-paste-input")).toHaveValue(share(770));
    await page.getByTestId("game-board-paste-submit").click();
    // Review pushed a second board; the web stack keeps the first in the DOM.
    await expect(value.last()).toContainText("770");
    await expect.poll(() => sent.length).toBe(3);
    expect(sent[2]?.status).toBe(200);
    // Review replaces exactly the 790 the player was shown, never a guess.
    expect(sent[2]?.expectedUpdatedAt).toBe(revision790);
  } finally {
    await deleteScratchUsers(users);
  }
});
