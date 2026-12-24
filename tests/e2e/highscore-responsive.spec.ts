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
    const search = page.getByPlaceholder("Search or paste a game's link");
    await search.fill("example.com");
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect(search).toHaveValue("example.com");
    await expect(page.getByTestId("add-game-link-row")).toBeVisible();

    // A wide home names both screens in its sidebar; a phone does not.
    await page.goto(`${highscore}/`);
    await page.getByTestId("games-sidebar-find").click();
    await expect(page).toHaveURL(`${highscore}/games/add`);
    await page.getByTestId("add-game-back").click();
    await page.getByTestId("games-sidebar-manage").click();
    await expect(page).toHaveURL(`${highscore}/games/manage`);
    await page.getByTestId("manage-library-back").click();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("games-library-bar")).toBeVisible();
    await expect(page.getByTestId("games-sidebar-find")).toHaveCount(0);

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
