import {
  deleteScratchUsers,
  expect,
  mintScratchUser,
  type ScratchUser,
  signIn,
  test,
} from "./support";

// Two ordinary scratch accounts, no admin privileges or impersonation audit
// messages. Simulate just the identity transitions and the delayed response.
for (const status of [200, 401]) {
  test(`a delayed profile ${status} cannot follow Stop impersonating`, async ({ page }) => {
    const users: ScratchUser[] = [];
    try {
      const player = await mintScratchUser("Player", "highscore");
      users.push(player);
      const admin = await mintScratchUser("Operator", "highscore");
      users.push(admin);
      await signIn(page, player);
      await page.route("**/v1/auth/session", (route) =>
        route.fulfill({
          json: {
            ...player,
            impersonation: {
              adminUserId: admin.user.id,
              adminEmail: admin.email,
              adminDisplayName: admin.user.displayName,
            },
          },
        }),
      );
      await page.route("**/v1/auth/impersonation/stop", (route) => route.fulfill({ json: admin }));
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const completed = Promise.withResolvers<void>();
      let saves = 0;
      await page.route("**/v1/users/me", async (route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        saves++;
        started.resolve();
        await release.promise;
        await route.fulfill({
          status,
          json:
            status === 200
              ? { user: { ...player.user, displayName: "Delayed edit" } }
              : { error: "expired", code: "UNAUTHORIZED" },
        });
        completed.resolve();
      });

      await page.goto("/profile");
      await page.getByTestId("you-edit-profile").click();
      await page.getByTestId("profile-display-name").fill("Delayed edit");
      await page.getByTestId("profile-save").click();
      await started.promise;
      await page.getByTestId("stop-impersonating").click();
      const profile = page.getByRole("button", { name: "Profile", exact: true });
      await expect(profile).toBeVisible();
      release.resolve();
      await completed.promise;
      await profile.click();
      await expect(page.getByTestId("you-name")).toHaveText("Smoke Operator");
      expect(saves).toBe(1);
    } finally {
      await deleteScratchUsers(users);
    }
  });
}
