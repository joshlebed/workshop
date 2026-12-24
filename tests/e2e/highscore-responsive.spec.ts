import { api, expect, mintScratchUser, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("resizing keeps the selected day and score draft and reflows the catalog", async ({
  page,
}) => {
  const viewer = await mintScratchUser("Resize");
  try {
    const backend = process.env.WORKSHOP_E2E_API_URL ?? "http://localhost:8787";
    const added = await page.request.post(`${backend}/v1/games`, {
      headers: { ...viewer.headers, "x-workshop-client": "highscore" },
      data: { url: "https://maptap.gg" },
    });
    await expect(added).toBeOK();
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`${highscore}/`);
    await page.getByRole("button", { name: "Yesterday", exact: true }).click();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("games-day-picker")).toHaveAccessibleName(/Showing Yesterday/);
    await page.getByRole("button", { name: "Open MapTap board" }).click();
    const input = page.getByTestId("game-board-paste-input");
    await input.fill("MapTap 75/100");
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.getByRole("button", { name: "Yesterday", exact: true })).toBeVisible();
    await expect(page.getByTestId("game-board-day-picker")).toHaveAccessibleName(
      /Showing Yesterday/,
    );
    await expect(input).toHaveValue("MapTap 75/100");
    await page.goto(`${highscore}/games/add`);
    const rows = page.locator('[data-testid^="catalog-games-row-"]');
    const sameLine = async () =>
      rows.evaluateAll(
        ([a, b]) => !!a && !!b && a.getBoundingClientRect().top === b.getBoundingClientRect().top,
      );
    await expect.poll(sameLine).toBe(true);
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(rows.nth(1)).toBeVisible();
    await expect.poll(sameLine).toBe(false);
    await page.getByTestId("add-game-open-link-sheet").click();
    const url = page.getByPlaceholder("The game's link");
    await url.fill("example.com");
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect(url).toHaveValue("example.com");
    await expect.poll(async () => (await url.boundingBox())?.width).toBeLessThan(560);

    await page.setViewportSize({ width: 375, height: 520 });
    await page.goto(`${highscore}/share`);
    const draft = page.getByTestId("share-game-score-input");
    const add = page.getByTestId("share-game-add-games");
    await draft.fill("Score in progress");
    // The full column, less the button that clears the result.
    await expect.poll(async () => (await draft.boundingBox())?.width).toBeGreaterThan(300);
    await page.setViewportSize({ width: 834, height: 1210 });
    await expect(draft).toHaveValue("Score in progress");
    await expect.poll(async () => (await add.boundingBox())?.x).toBeGreaterThan(417);
    await expect(add).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await draft.boundingBox())?.width).toBeGreaterThan(330);
  } finally {
    await api(viewer, "DELETE", "/v1/users/me");
  }
});

test("phone boards keep daily actions beside the name and removal below scores", async ({
  page,
}) => {
  const viewer = await mintScratchUser("Header", { client: "highscore" });
  try {
    const { game } = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/connections",
    });
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${highscore}/games/${game.id}`);
    const title = page.getByTestId("game-board-title");
    await expect(title).toHaveText("Connections");
    await page.evaluate(() => document.fonts.ready);
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      const name = await title.boundingBox();
      if (!name) throw new Error("Missing title");
      let right = name.x + name.width;
      for (const id of ["game-board-title-link", "game-board-day-picker", "game-board-poke"]) {
        const button = await page.getByTestId(id).boundingBox();
        if (!button) throw new Error(`Missing ${id}`);
        expect(button.x).toBeGreaterThanOrEqual(right);
        expect(button.width).toBeGreaterThanOrEqual(44);
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(button.y + button.height / 2).toBeCloseTo(name.y + name.height / 2, 0);
        right = button.x + button.width;
      }
      expect(right).toBeLessThanOrEqual(width);
    }
    await expect(
      page.getByTestId("game-board-scroll").getByTestId("game-board-remove"),
    ).toBeVisible();
  } finally {
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
