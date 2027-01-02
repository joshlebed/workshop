import type { Locator } from "@playwright/test";
import { api, expect, mintScratchUser, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("swipe anywhere on the challenge sheet without activating a button or friend", async ({
  page,
}) => {
  const viewer = await mintScratchUser("Challenger");
  const friend = await mintScratchUser("Opponent");
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    const backend = process.env.WORKSHOP_E2E_API_URL ?? "http://localhost:8787";
    const added = await page.request.post(`${backend}/v1/games`, {
      headers: { ...viewer.headers, "x-workshop-client": "highscore" },
      data: { url: "https://maptap.gg" },
    });
    await expect(added).toBeOK();
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    await page.goto(`${highscore}/`);
    await page.getByRole("button", { name: "Open MapTap board" }).click();
    const open = page.getByRole("button", { name: "Challenge or poke friends in MapTap" });
    const title = page.getByTestId("challenge-menu-title");
    const link = page.getByTestId("challenge-menu-link");
    const row = page.getByTestId(`challenge-menu-row-${friend.user.id}-open`);
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/(challenge-link|nudges)$/.test(request.url()))
        writes.push(request.url());
    });
    const pull = async (target: Locator, distance: number) => {
      // Measure only once the sheet has finished sliding in.
      let last: number | undefined;
      await expect
        .poll(async () => {
          const previous = last;
          last = (await title.boundingBox())?.y;
          return last !== undefined && last === previous;
        })
        .toBe(true);
      await target.hover();
      const box = await target.boundingBox();
      const start = await title.boundingBox();
      if (!box || !start) throw new Error("Challenge sheet missing");
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + distance, { steps: 10 });
      await expect.poll(async () => (await title.boundingBox())?.y).toBeGreaterThan(start.y);
      await page.mouse.up();
      return start.y;
    };
    await open.click();
    await expect(row).toBeVisible();
    const top = await pull(link, 16);
    await expect.poll(async () => (await title.boundingBox())?.y).toBeCloseTo(top, 0);
    expect(writes).toEqual([]);
    for (const target of [row, link, title]) {
      await pull(target, 90);
      await expect(title).toBeHidden();
      expect(writes).toEqual([]);
      await open.click();
    }
    await page.getByRole("button", { name: "Done" }).click();
    await expect(title).toBeHidden();
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
    await api(viewer, "DELETE", "/v1/users/me");
  }
});

test("Play works by keyboard and a pending first Wordle score ranks lower first", async ({
  page,
  context,
}) => {
  const viewer = await mintScratchUser("Player", { client: "highscore" });
  const friend = await mintScratchUser("Opponent", { client: "highscore" });
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    const { game } = await api<{ game: { id: string } }>(friend, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle/index.html",
    });
    const day = new Date().toISOString().slice(0, 10);
    const share = (guesses: number) =>
      `Wordle 1,646 ${guesses}/6\n\n${"⬛🟨⬛⬛⬛\n".repeat(guesses - 1)}🟩🟩🟩🟩🟩`;
    await api(friend, "PUT", `/v1/games/${game.id}/scores`, {
      periodKey: day,
      scoreRaw: share(4),
    });
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/games/${game.id}?date=${day}`);
    const play = page.getByRole("link", { name: "Play Wordle" });
    await expect(play).toHaveAttribute("target", "_blank");
    await context.route("https://www.nytimes.com/games/wordle/**", (route) =>
      route.fulfill({ body: "Wordle" }),
    );
    const popup = page.waitForEvent("popup");
    await play.press("Enter");
    const gamePage = await popup;
    await expect(gamePage).toHaveURL(/^https:\/\/www\.nytimes\.com\/games\/wordle/);
    await gamePage.close();
    const add = page.getByTestId("game-board-add");
    await expect(add).toHaveAccessibleName("Add to My Games, Wordle");
    await page.getByTestId("game-board-paste-input").fill(share(2));
    await expect(add).toHaveAccessibleName("Add without posting, Wordle");
    await expect(page.getByText("Not right?")).toBeVisible();
    await page.route(`**/games/${game.id}/scores`, async (route) => {
      if (route.request().method() === "PUT") await paused;
      await route.continue();
    });
    await page.getByRole("button", { name: "Post score and add game" }).click();
    const rows = page.locator('[data-testid^="game-board-row-"]');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("data-testid", `game-board-row-${viewer.user.id}`);
    await expect(add).toHaveCount(0);
    await expect(page.getByTestId("game-board-day-picker")).toHaveCount(0);
    await expect(page.getByTestId("game-board-manage")).toHaveCount(0);
    release();
    await expect(page.getByTestId("game-board-day-picker")).toBeVisible();
    await expect(page.getByTestId("game-board-manage")).toBeVisible();
    await expect(rows.first()).toHaveAttribute("data-testid", `game-board-row-${viewer.user.id}`);
  } finally {
    release();
    await api(friend, "DELETE", "/v1/users/me");
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
