import { api, expect, mintScratchUser, type ScratchUser, seedSession, test } from "./helpers";

// HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-global-best
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const wordleShare = (guesses: number) =>
  `Wordle 1,646 ${guesses}/6\n\n${"⬛🟨⬛⬛⬛\n".repeat(guesses - 1)}🟩🟩🟩🟩🟩`;

test("the day's global best stays hidden until I post, marks a match, and counts me only by choice", async ({
  page,
}) => {
  const users: ScratchUser[] = [];
  const mint = async (name: string) => {
    const user = await mintScratchUser(name, { client: "highscore" });
    users.push(user);
    return user;
  };
  try {
    const viewer = await mint("Viewer");
    const strangers = [await mint("StrangerA"), await mint("StrangerB"), await mint("StrangerC")];
    const { game } = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    };
    const today = day(0);
    const post = (user: ScratchUser, guesses: number, periodKey: string) =>
      api(user, "PUT", `/v1/games/${game.id}/scores`, {
        periodKey,
        scoreRaw: wordleShare(guesses),
      });
    for (const [i, stranger] of strangers.entries()) {
      await api(stranger, "PUT", "/v1/me/global-best", { sharing: true });
      await post(stranger, 3 + i, today);
      await post(stranger, 4, day(-1));
    }

    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`${highscore}/games/${game.id}?date=${today}`);
    const strip = page.getByTestId("global-best");
    const value = page.getByTestId("global-best-value");
    const caption = page.getByTestId("global-best-caption");
    const open = page.getByTestId("global-best-open");
    await expect(page.getByTestId("global-best-label")).toHaveText("Today's global best");
    await expect(caption).toHaveText("Post your score to see it");
    await expect(value).toHaveCount(0);

    // Posting reveals it. A better score of mine is private until I choose.
    await page.getByTestId("game-board-paste-input").fill(wordleShare(2));
    await page.getByTestId("game-board-paste-submit").click();
    await expect(value).toHaveText("3");
    await expect(caption).toHaveText("Your score beats it but isn't counted");
    await expect(strip).not.toContainText("Stranger");

    await open.click();
    await expect(page.getByTestId("global-best-sheet")).toContainText("This score and every one");
    await page.getByTestId("global-best-join").click();
    await expect(value).toHaveText("2");
    await expect(caption).toHaveText("You matched it");

    // Yesterday has its own number, and my score today is not part of it.
    await page.goto(`${highscore}/games/${game.id}?date=${day(-1)}`);
    await expect(page.getByTestId("global-best-label")).toHaveText("Global best · Yesterday");
    await expect(value).toHaveText("4");
    await page.goto(`${highscore}/games/${game.id}?date=${day(-2)}`);
    await expect(caption).toHaveText("Not enough players opted in");
    await expect(value).toHaveCount(0);

    // Stopping, from the profile, takes my score back at once.
    await page.goto(`${highscore}/profile`);
    await page.getByTestId("open-global-best").click();
    await page.getByTestId("global-best-leave").click();
    await expect(page.getByTestId("toast-success")).toHaveText("Your scores no longer count");
    await page.goto(`${highscore}/games/${game.id}?date=${today}`);
    await expect(value).toHaveText("3");
    await expect(open).toHaveText("Count mine");
  } finally {
    for (const user of users) await api(user, "DELETE", "/v1/users/me");
  }
});
