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

    await api(friend, "POST", `${scores}/${day}/${friend.user.id}/comments`, {
      body: "Thanks!",
      requestId: "owner-reply",
    });
    await page.goto(`${highscore}/inbox`);
    await page.getByRole("button", { name: /Maya replied in a Wordle thread/ }).click();
    await expect(page.getByRole("heading", { name: "Maya’s score" })).toBeVisible();
    await expect(page.getByText("Thanks!")).toBeVisible();
    await close.click();
    await expect(input).toHaveCount(0);
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
    await api(viewer, "DELETE", "/v1/users/me");
  }
});

test("Home opens the matching thread, updates counts and keeps the card link", async ({ page }) => {
  const viewer = await mintScratchUser("HomeAlex", { client: "highscore", displayName: "Alex" });
  const friend = await mintScratchUser("HomeMaya", { client: "highscore", displayName: "Maya" });
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    const { game } = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    const day = new Date().toISOString().slice(0, 10);
    const scores = `/v1/games/${game.id}/scores`;
    const result = { periodKey: day, scoreRaw: "Wordle 1,449 3/6", note: "Lucky guess" };
    await api(friend, "PUT", scores, result);
    await api(viewer, "PUT", scores, {
      ...result,
      scoreRaw: "Wordle 1,449 4/6",
      note: "Tricky one",
    });
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/`);
    const card = page.getByTestId(`game-card-${game.id}`);
    const replies = card.getByTestId(`game-card-replies-${friend.user.id}`);
    const own = card.getByTestId(`game-card-replies-${viewer.user.id}`);
    const input = page.getByTestId("reply-input");
    const close = page.getByRole("button", { name: "Close replies" });
    await expect(replies).toBeVisible();
    await expect(replies).toHaveText("");
    await expect(own).toHaveCount(0);
    await card.getByRole("button", { name: "Reply to Maya’s score" }).press("Enter");
    await expect(input).toBeFocused();
    await input.fill("How did you get it in three?");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(page.getByText("How did you get it in three?")).toBeVisible();
    await close.click();
    await expect(input).toHaveCount(0);
    await expect(page).toHaveURL(`${highscore}/`);
    await expect(replies).toHaveText("1");
    await expect(page.getByText("How did you get it in three?")).toHaveCount(0);
    await api(friend, "PUT", scores, { ...result, note: null });
    await api(friend, "POST", `${scores}/${day}/${viewer.user.id}/comments`, {
      body: "It was tough!",
      requestId: "home-reply",
    });
    await page.reload();
    await expect(own).toHaveText("1");
    await expect(replies).toHaveText("1");
    await expect(card.getByText("Lucky guess")).toHaveCount(0);
    await replies.click();
    await expect(page.getByText("How did you get it in three?")).toBeVisible();
    await expect(input).not.toBeFocused();
    await page.getByRole("button", { name: "Options for your reply" }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Delete reply" }).click();
    await expect(page.getByText("How did you get it in three?")).toHaveCount(0);
    await close.click();
    await expect(input).toHaveCount(0);
    await expect(replies).toHaveCount(0);
    await own.click();
    await expect(page.getByText("It was tough!")).toBeVisible();
    await close.click();
    await expect(input).toHaveCount(0);
    await card.getByTestId(`game-card-value-${friend.user.id}`).click();
    await expect(page.getByTestId(`game-board-row-${friend.user.id}`)).toBeVisible();
    await expect(page.getByTestId(`game-board-replies-${viewer.user.id}`)).toHaveText("1");
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
    await api(viewer, "DELETE", "/v1/users/me");
  }
});

test("spoilers wait for a score or confirmation for this game and day", async ({ page }) => {
  const viewer = await mintScratchUser("SpoilerAlex", { client: "highscore", displayName: "Alex" });
  const friend = await mintScratchUser("SpoilerMaya", { client: "highscore", displayName: "Maya" });
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    const add = async (url: string) =>
      (await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", { url })).game.id;
    const wordle = await add("https://www.nytimes.com/games/wordle");
    const connections = await add("https://www.nytimes.com/games/connections");
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    for (const [game, periodKey, note] of [
      [wordle, today, "Two vowels"],
      [wordle, yesterday, "Yesterday’s answer"],
      [connections, today, "All birds"],
    ] as const) {
      const scores = `/v1/games/${game}/scores`;
      await api(friend, "PUT", scores, {
        periodKey,
        note,
        noteSpoiler: true,
        scoreRaw: game === wordle ? "Wordle 1,449 3/6" : "Connections\nPuzzle #512\n🟨🟨🟨🟨",
      });
      await api(friend, "POST", `${scores}/${periodKey}/${friend.user.id}/comments`, {
        body: `${note} was tricky`,
        spoiler: true,
        requestId: crypto.randomUUID(),
      });
    }
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/games/${wordle}?date=${yesterday}`);
    await expect(page.getByText("Yesterday’s answer", { exact: true })).toBeVisible();
    await page.getByTestId(`game-board-replies-${friend.user.id}`).click();
    await expect(page.getByText("Yesterday’s answer was tricky")).toBeVisible();

    await page.goto(`${highscore}/`);
    const reveal = page.getByRole("button", { name: "Show spoilers for Wordle today" });
    const hidden = page.getByText(/Two vowels|All birds/);
    await expect(reveal).toBeVisible();
    await expect(hidden).toHaveCount(0);
    await expect(page.getByLabel(/Two vowels|All birds/)).toHaveCount(0);
    const wordleCard = page.getByTestId(`game-card-${wordle}`);
    await wordleCard.getByTestId(`game-card-replies-${friend.user.id}`).click();
    const sheet = page.getByTestId("score-replies");
    const input = page.getByTestId("reply-input");
    await input.fill("Lucky guess");
    const checkbox = sheet.getByRole("checkbox", { name: "Spoiler", exact: true });
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await sheet.getByRole("button", { name: "Close replies" }).click();
    await expect(input).toHaveCount(0);
    await wordleCard.getByTestId(`game-card-replies-${friend.user.id}`).click();
    await expect(checkbox).toBeChecked();
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(checkbox).not.toBeChecked();
    await expect(sheet.getByRole("button", { name: /Show spoilers/ })).toHaveCount(2);
    await expect(page.getByText("Lucky guess")).toBeVisible();
    await sheet
      .getByRole("button", { name: /Show spoilers/ })
      .last()
      .click();
    await expect(
      page.getByText(
        "You haven’t posted your score yet. Are you sure you want to see today's Wordle spoilers?",
        { exact: true },
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(hidden).toHaveCount(0);
    await sheet
      .getByRole("button", { name: /Show spoilers/ })
      .first()
      .click();
    await page.getByRole("button", { name: "Show all", exact: true }).click();
    await expect(sheet.getByText("Two vowels was tricky")).toBeVisible();
    await expect(sheet.getByText("Lucky guess")).toBeVisible();
    await page.reload();
    await expect(wordleCard.getByText("Two vowels")).toBeVisible();
    await expect(page.getByText("All birds")).toHaveCount(0);

    await page.goto(`${highscore}/games/${connections}?date=${today}`);
    await expect(page.getByRole("button", { name: /Show spoilers for Connections/ })).toBeVisible();
    await page
      .getByTestId("game-board-paste-input")
      .fill("Connections\nPuzzle #512\n🟨🟨🟨🟨\n🟩🟩🟩🟩\n🟦🟦🟦🟦\n🟪🟪🟪🟪");
    await page.getByTestId("game-board-note-input").fill("I spotted the birds");
    const noteCheckbox = page.getByRole("checkbox", { name: "Spoiler", exact: true });
    await noteCheckbox.click();
    await page.getByTestId("game-board-paste-submit").click();
    await expect(page.getByText("All birds", { exact: true })).toBeVisible();
    await page.getByTestId(`game-board-replies-${friend.user.id}`).click();
    await expect(page.getByText("All birds was tricky")).toBeVisible();
    await page.reload();
    await page.getByTestId("game-board-edit-score").click();
    await expect(noteCheckbox).toBeChecked();
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
