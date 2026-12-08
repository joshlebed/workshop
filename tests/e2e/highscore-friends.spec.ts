import { api, expect, mintScratchUser, type ScratchUser, seedSession, test } from "./helpers";

// Opt in against the running HighScore dev server:
// HIGHSCORE_E2E_URL=http://localhost:8083 pnpm exec playwright test highscore-friends
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("friend lists share request state, keep failed adds retryable, and separate profile navigation", async ({
  page,
}) => {
  const users: ScratchUser[] = [];
  try {
    for (const name of ["Viewer", "Friend", "Suggested", "Incoming", "ZMutual"]) {
      users.push(await mintScratchUser(name));
    }
    const [viewer, friend, suggested, incoming, mutual] = users;
    if (!viewer || !friend || !suggested || !incoming || !mutual)
      throw new Error("Missing scratch users");
    for (const other of [viewer, suggested, incoming, mutual]) {
      await api(friend, "POST", "/v1/friends/requests", { userId: other.user.id });
      await api(other, "POST", "/v1/friends/requests", { userId: friend.user.id });
    }
    await api(viewer, "POST", "/v1/friends/requests", { userId: mutual.user.id });
    await api(mutual, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await api(incoming, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    await page.goto(`${highscore}/friends`);
    await page.getByRole("button", { name: "E2E Friend", exact: true }).click();
    await page.getByTestId("friend-profile-friends-toggle").click();
    const list = page.getByTestId("profile-friends");
    await expect(list.locator('[data-testid$="-open"]')).toHaveText([
      /E2E Viewer.*You/,
      /E2E ZMutual.*Friends with you/,
      /E2E Incoming/,
      /E2E Suggested/,
    ]);
    await expect(list.getByRole("button", { name: /Remove/ })).toHaveCount(0);
    await expect(list.getByRole("button", { name: "Add E2E Viewer" })).toHaveCount(0);

    // A rejected write must not claim Requested or navigate away.
    await page.route("**/v1/friends/requests", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: '{"error":"Try again"}',
        });
      } else await route.continue();
    });
    const add = list.getByRole("button", { name: "Add E2E Suggested", exact: true });
    await add.click();
    await expect(add).toBeEnabled();
    await expect(list.getByRole("button", { name: "Requested E2E Suggested" })).toHaveCount(0);
    await page.unroute("**/v1/friends/requests");
    await add.click();
    await expect(list.getByRole("button", { name: "Requested E2E Suggested" })).toBeDisabled();
    await expect(page).toHaveURL(`${highscore}/friends/${friend.user.id}`);

    // Inbound cross-requests become friendships, not another pending request.
    await list.getByRole("button", { name: "Accept E2E Incoming", exact: true }).click();
    await expect(list.getByRole("button", { name: "Accept E2E Incoming" })).toHaveCount(0);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("button", { name: "Requested E2E Suggested" })).toBeDisabled();
    await expect(
      page.getByTestId("friends-list").getByRole("button", { name: "E2E Incoming" }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Requested E2E Suggested" })).toBeDisabled();
    await expect(page.getByRole("button", { name: /Remove/ })).toHaveCount(0);
  } finally {
    // Only accounts minted by this test, never snapshot users.
    for (const user of users) await api(user, "DELETE", "/v1/users/me");
  }
});
