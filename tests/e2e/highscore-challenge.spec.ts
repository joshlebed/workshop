import { api, expect, mintScratchUser, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("a short pull restores the challenge sheet and a downward drag closes it", async ({
  page,
}) => {
  const viewer = await mintScratchUser("Challenger");
  try {
    const backend = process.env.WORKSHOP_E2E_API_URL ?? "http://localhost:8787";
    const added = await page.request.post(`${backend}/v1/games`, {
      headers: { ...viewer.headers, "x-workshop-client": "highscore" },
      data: { url: "https://maptap.gg" },
    });
    await expect(added).toBeOK();
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    await page.goto(`${highscore}/`);
    await page.getByRole("button", { name: "Open MapTap leaderboard" }).click();
    const open = page.getByRole("button", { name: "Poke or challenge friends in MapTap" });
    const title = page.getByTestId("challenge-menu-title");
    await open.click();
    await expect(page.getByTestId("challenge-menu-empty")).toBeVisible();

    // Hover waits for the entrance animation to settle.
    await title.hover();
    const box = await title.boundingBox();
    if (!box) throw new Error("Challenge header missing");
    const pull = async (distance: number) => {
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + distance, { steps: 10 });
      await expect.poll(async () => (await title.boundingBox())?.y).toBeGreaterThan(box.y);
      await page.mouse.up();
    };
    await pull(16);
    await expect.poll(async () => (await title.boundingBox())?.y).toBeCloseTo(box.y, 0);
    await pull(120);
    await expect(title).toBeHidden();

    await open.click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(title).toBeHidden();
  } finally {
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
