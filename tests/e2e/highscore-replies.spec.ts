import { api, expect, mintScratchUser, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("a bare score opens for repeated replies, and the closed board only shows their count", async ({
  page,
}) => {
  const viewer = await mintScratchUser("Alex", { client: "highscore", displayName: "Alex" });
  const friend = await mintScratchUser("Maya", { client: "highscore", displayName: "Maya" });
  try {
    for (const [a, b] of [
      [viewer, friend],
      [friend, viewer],
    ] as const) {
      await api(a, "POST", "/v1/friends/requests", { userId: b.user.id });
    }
    const { game } = await api<{ game: { id: string } }>(friend, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    const day = new Date().toISOString().slice(0, 10);
    const scores = `/v1/games/${game.id}/scores`;
    await api(friend, "PUT", scores, {
      periodKey: day,
      scoreRaw: "Wordle 1,449 2/6\n\n⬛🟨⬛⬛⬛\n🟩🟩🟩🟩🟩",
    });
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/games/${game.id}?date=${day}`);
    const indicator = page.getByTestId(`game-board-replies-${friend.user.id}`);
    const value = page.getByTestId(`game-board-value-${friend.user.id}`);
    const input = page.getByTestId("reply-input");
    const close = page.getByRole("button", { name: "Close replies" });
    const send = page.getByRole("button", { name: "Send reply" });
    await expect(value).toBeVisible();
    await expect(indicator).toHaveCount(0);
    await value.click();
    await expect(input).toBeFocused();
    await input.fill("Nice one!");
    await close.click();
    await expect(input).toHaveCount(0);
    await page.getByRole("button", { name: /Reply to Maya’s score/ }).press("Enter");
    await expect(input).toHaveValue("Nice one!");
    await send.click();
    await expect(page.getByText("Nice one!")).toBeVisible();
    await input.fill("What was your first guess?");
    await send.click();
    await expect(page.getByText("What was your first guess?")).toBeVisible();
    await close.click();
    await expect(input).toHaveCount(0);
    await page.reload();
    await expect(indicator).toHaveText("2");
    await expect(page.getByText("Nice one!")).toHaveCount(0);
    await indicator.click();
    await expect(page.getByText("Nice one!")).toBeVisible();
    await expect(input).not.toBeFocused();
    await page.getByRole("button", { name: "Options for your reply" }).last().click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Delete reply" }).click();
    await expect(page.getByText("What was your first guess?")).toHaveCount(0);
    await close.click();
    await expect(indicator).toHaveText("1");
    await api(friend, "PUT", scores, {
      periodKey: day,
      scoreRaw: "Wordle 1,449 2/6",
      note: "A lucky guess",
    });
    await page.reload();
    await expect(page.getByText("A lucky guess")).toBeVisible();
    await expect(indicator).toHaveText("1");
    await page.getByText("A lucky guess").click();
    await expect(page.getByText("Nice one!")).toBeVisible();
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
