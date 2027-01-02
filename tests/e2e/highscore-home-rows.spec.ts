import type { Page } from "@playwright/test";
import { api, expect, mintScratchUser, type ScratchUser, seedSession, test } from "./helpers";

// A home row's recap, label, poke hand and score box once shared one line, so a
// long share beside a nine-digit score ran one word a line (up to 600px tall).
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const day = () => new Date().toISOString().slice(0, 10);

const ONE_LINE = (n: string) => `I got ${n} people in today’s Ring Hunt: Ring of Flames!`;
const MANY_LINES = [
  "Ring Hunt marathon #128",
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `🐇 Hop ${n}: picked the same answer as the crowd ✅`),
  "Total: 123,750,000",
  "Can you hop further than me?",
].join("\n");

/** Posts to a game no parser knows, picking `value` as the score like the composer does. */
async function postPicked(user: ScratchUser, gameId: string, scoreRaw: string, value: number) {
  const scores = `/v1/games/${gameId}/scores`;
  const { preview } = await api<{
    preview: { teach?: { candidates: { id: string; value: number }[] } };
  }>(user, "POST", `${scores}/preview`, { scoreRaw });
  const featureId = preview.teach?.candidates.find((c) => c.value === value)?.id;
  expect(featureId).toBeTruthy();
  await api(user, "PUT", scores, {
    periodKey: day(),
    scoreRaw,
    pick: { kind: "feature", featureId },
    ...(value === 123750000 ? { note: "Pure luck" } : {}),
  });
}

/** Every visible piece of the row sits inside it, and none covers another. */
async function expectTidyRow(page: Page, userId: string, score: string) {
  const row = page.getByTestId(`game-card-row-${userId}`);
  const value = row.getByTestId(`game-card-value-${userId}`);
  await expect(value).toHaveText(score);
  const box = async (testId: string) => {
    const found = await row.getByTestId(testId).boundingBox();
    if (!found) throw new Error(`${testId} is not drawn`);
    return found;
  };
  const number = await box(`game-card-value-${userId}`);
  const recap = await box(`game-card-score-${userId}`);
  const outer = await row.boundingBox();
  if (!outer) throw new Error("row is not drawn");
  // One line of digits, whole: the box is a line tall and holds all its text.
  expect(number.height).toBeLessThan(30);
  expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(number.x + number.width).toBeLessThanOrEqual(outer.x + outer.width);
  // The recap has the row to itself under the score.
  expect(recap.y).toBeGreaterThanOrEqual(number.y + number.height - 1);
  expect(recap.width).toBeGreaterThan(outer.width * 0.7);
  expect(recap.height).toBeLessThan(90);
  await expect(row).not.toContainText("Score:");
}

test("long shares and nine-digit scores stay readable on a phone", async ({ page }) => {
  const mk = (name: string) => mintScratchUser(name, { displayName: name, client: "highscore" });
  const [viewer, friend] = await Promise.all([mk("Alex"), mk("Maya")]);
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    const add = (url: string) =>
      api<{ game: { id: string } }>(viewer, "POST", "/v1/games", { url }).then((r) => r.game.id);
    const long = await add(`https://ring-hunt-${Date.now()}.example/`);
    const wordle = await add("https://www.nytimes.com/games/wordle");
    await postPicked(friend, long, MANY_LINES, 123750000);
    await postPicked(viewer, long, ONE_LINE("81,985,301"), 81985301);
    const grid = "Wordle 1,659 3/6\n\n⬛🟨⬛⬛⬛\n🟩🟩⬛🟩⬛\n🟩🟩🟩🟩🟩";
    await api(viewer, "PUT", `/v1/games/${wordle}/scores`, { periodKey: day(), scoreRaw: grid });

    await seedSession(page, viewer.token);
    const card = page.getByTestId(`game-card-${long}`);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${highscore}/`);
      await expect(card.getByText("Maya", { exact: true })).toBeVisible();
      await expectTidyRow(page, friend.user.id, "123,750,000");
      const mine = card.getByTestId(`game-card-row-${viewer.user.id}`);
      await expect(mine.getByTestId(`game-card-value-${viewer.user.id}`)).toHaveText("81,985,301");
      await expect(mine).not.toContainText("Score:");
      // A short grid keeps its one compact row: the score sits beside it.
      const short = page.getByTestId(`game-card-${wordle}`);
      const grid = await short.getByTestId(`game-card-score-${viewer.user.id}`).boundingBox();
      const score = await short.getByTestId(`game-card-value-${viewer.user.id}`).boundingBox();
      expect(score?.x).toBeGreaterThan((grid?.x ?? 0) + 100);
      expect(score?.y).toBeLessThan((grid?.y ?? 0) + (grid?.height ?? 0));
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    }

    // The row's own controls still work, and the recap opens the whole result.
    await card.getByRole("button", { name: "Poke Maya" }).click();
    await expect(page.getByTestId("toast-success")).toHaveText("You poked Maya");
    await card.getByRole("button", { name: "Reply to Maya’s score" }).click();
    await expect(page.getByTestId("reply-input")).toBeVisible();
    await page.getByRole("button", { name: "Close replies" }).click();
    await card.getByTestId(`game-card-score-${friend.user.id}`).click();
    await expect(page.getByTestId(`game-board-score-${friend.user.id}`)).toContainText(
      "Can you hop further than me?",
    );
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
