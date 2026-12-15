import { seedSession } from "../e2e/helpers";
import { expect, test } from "./support";

// This race needs controlled identities and a delayed response. Keep it
// entirely in the browser so it never creates an admin, sends audit events
// or spends the real /auth budget shared by the other smoke scenarios.
function identity(id: string) {
  return {
    token: `synthetic-${id}`,
    needsDisplayName: false,
    impersonation: null,
    user: {
      id,
      displayName: `Smoke ${id}`,
      email: `${id}@example.invalid`,
      isAdmin: id === "Operator",
      avatarUrl: null,
      letterboxdUsername: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  };
}

for (const status of [200, 401]) {
  test(`a delayed profile ${status} cannot follow Stop impersonating`, async ({ page }) => {
    const player = identity("Player");
    const admin = identity("Operator");
    await seedSession(page, player.token);
    await page.route("**/v1/**", (route) =>
      route.fulfill({
        json: {
          games: [],
          friends: [],
          incoming: [],
          outgoing: [],
          requests: [],
          pending: [],
          flags: {},
          items: [],
        },
      }),
    );
    await page.route("**/v1/auth/session", (route) =>
      route.fulfill({
        json: {
          ...player,
          impersonation: {
            adminUserId: admin.user.id,
            adminEmail: admin.user.email,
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
  });
}
