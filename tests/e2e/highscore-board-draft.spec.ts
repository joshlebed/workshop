import type { Page } from "@playwright/test";
import { api, expect, mintScratchUser, seedSession, test } from "./helpers";

// HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-board-draft
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

/** Come back to the tab at `time`, which reads the clock and the games list again. */
async function comeBack(page: Page, time: Date) {
  await page.clock.setFixedTime(time);
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
}

test("a draft survives the board reloading at midnight and a resize, but not another day", async ({
  page,
}) => {
  const viewer = await mintScratchUser("BoardDraft", { client: "highscore" });
  try {
    const { game } = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    const tonight = new Date();
    tonight.setHours(23, 50, 0, 0);
    await page.clock.setFixedTime(tonight);
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/games/${game.id}`);
    const input = page.getByTestId("game-board-paste-input");
    const note = page.getByTestId("game-board-note-input");
    const result = "Wordle 1,646 2/6\n\n⬛🟨⬛⬛⬛\n🟩🟩🟩🟩🟩";
    await input.fill(result);
    await note.fill("half typed");

    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(page.getByText("Scores by day")).toBeVisible();
    await expect(input).toHaveValue(result);
    await page.setViewportSize({ width: 390, height: 844 });

    // Hold the new day's list, so the board gives way to its loading state.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/v1/games?period=*", async (route) => {
      await held;
      await route.continue();
    });
    await comeBack(page, new Date(tonight.getTime() + 20 * 60_000));
    await expect(input).toHaveCount(0);
    release();
    await expect(input).toHaveValue(result);
    await expect(note).toHaveValue("half typed");

    await page.getByTestId("game-board-day-picker").click();
    await page.getByRole("button", { name: "Yesterday", exact: true }).click();
    await expect(input).toHaveValue("");
  } finally {
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
