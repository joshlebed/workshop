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
    await page.getByRole("button", { name: "Open MapTap leaderboard" }).click();
    const open = page.getByRole("button", { name: "Poke or challenge friends in MapTap" });
    const title = page.getByTestId("challenge-menu-title");
    const link = page.getByTestId("challenge-menu-link");
    const row = page.getByTestId(`challenge-menu-row-${friend.user.id}-open`);
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/(challenge-link|nudges)$/.test(request.url()))
        writes.push(request.url());
    });
    const pull = async (target: Locator, distance: number) => {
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
