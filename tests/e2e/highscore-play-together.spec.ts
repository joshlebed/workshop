import { api, expect, mintScratchUser, newLanedContext, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("a friend can review a teammate’s result and join from an empty home", async ({
  page,
  browser,
}) => {
  const maya = await mintScratchUser("Sender", { client: "highscore", displayName: "Maya" });
  const alex = await mintScratchUser("Recipient", { client: "highscore", displayName: "Alex" });
  const viewer = await mintScratchUser("Viewer", { client: "highscore", displayName: "Quinn" });
  const audience = await newLanedContext(browser, "audience");
  const second = await newLanedContext(browser, "recipient");
  try {
    await api(maya, "POST", "/v1/friends/requests", { userId: alex.user.id });
    await api(alex, "POST", "/v1/friends/requests", { userId: maya.user.id });
    await api(maya, "POST", "/v1/games", { url: "https://www.nytimes.com/games/wordle" });
    await api(viewer, "POST", "/v1/games", { url: "https://www.nytimes.com/games/wordle" });
    await api(viewer, "POST", "/v1/friends/requests", { userId: alex.user.id });
    await api(alex, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await seedSession(page, maya.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/share`);
    await page
      .getByTestId("share-game-score-input")
      .fill("Wordle 1,646 3/6\n\n⬛🟨⬛⬛⬛\n🟩🟩⬛🟩⬛\n🟩🟩🟩🟩🟩");
    await page.getByTestId("share-game-note").fill("Teamwork!");
    await page.getByTestId("share-game-post-suggestion").click();
    await page.getByRole("button", { name: "Played together? Invite friends" }).click();
    await page.getByRole("button", { name: "Invite Alex" }).click();
    await expect(page.getByRole("button", { name: "Invited Alex" })).toBeVisible();
    await page.getByRole("button", { name: "Done", exact: true }).click();

    await seedSession(second, alex.token);
    const friend = await second.newPage();
    await friend.setViewportSize({ width: 375, height: 667 });
    await friend.goto(`${highscore}/`);
    await friend.getByRole("button", { name: "Review", exact: true }).click();
    await expect(friend.getByText(/Wordle 1,646/)).toBeVisible();
    await expect(friend.getByText("Teamwork!")).toHaveCount(0);
    await friend.getByRole("button", { name: "Post together", exact: true }).click();
    await expect(friend.getByTestId("score-invite")).toHaveCount(0);
    await expect(friend.getByTestId(`game-card-row-${alex.user.id}`)).toContainText("Alex & Maya");
    await expect(page.getByTestId(`game-card-row-${maya.user.id}`)).toContainText("Maya & Alex", {
      timeout: 15000,
    });
    await friend.getByRole("button", { name: "Open Wordle board" }).click();
    await expect(friend.getByTestId(`game-board-value-${alex.user.id}`)).toHaveText("3");
    await expect(friend.getByTestId(`game-board-note-${alex.user.id}`)).toHaveCount(0);
    await expect(friend.getByTestId(`game-board-note-${maya.user.id}`)).toContainText("Teamwork!");
    await friend.getByTestId(`game-board-note-${maya.user.id}`).click();
    await expect(friend.getByRole("heading", { name: "Maya’s score" })).toBeVisible();

    // Quinn is only Alex’s friend. Maya is credited without exposing her note.
    await seedSession(audience, viewer.token);
    const observer = await audience.newPage();
    await observer.goto(`${highscore}/`);
    await expect(observer.getByTestId("crosspost-names")).toHaveText("Alex & Maya");
    await expect(observer.getByText("Teamwork!")).toHaveCount(0);

    // Now Quinn knows both players. The single result and note must both survive.
    await api(viewer, "POST", "/v1/friends/requests", { userId: maya.user.id });
    await api(maya, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await observer.reload();
    await expect(observer.getByTestId("crosspost-names")).toHaveText("Maya & Alex");
    await expect(observer.locator('[data-testid^="game-card-row-"]')).toHaveCount(1);
    await observer.getByRole("button", { name: "Open Wordle board" }).click();
    await expect(observer.getByTestId(`game-board-note-${maya.user.id}`)).toContainText(
      "Teamwork!",
    );
    await expect(observer.locator('[data-testid^="game-board-value-"]')).toHaveCount(1);
  } finally {
    await audience.close();
    await api(viewer, "DELETE", "/v1/users/me");
    await second.close();
    await api(alex, "DELETE", "/v1/users/me");
    await api(maya, "DELETE", "/v1/users/me");
  }
});
