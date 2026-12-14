import {
  cleanupScratchUser,
  createScratchList,
  disableAutoDevSignIn,
  expect,
  mintScratchUser,
  redirectDevSignIn,
  test,
} from "./helpers";

test("switching accounts never restores the previous user's lists", async ({ page }) => {
  const a = await mintScratchUser("CacheA");
  const b = await mintScratchUser("CacheB");
  try {
    const first = await createScratchList(a, { name: "private-a" });
    const second = await createScratchList(b, { name: "private-b" });
    await disableAutoDevSignIn(page);
    await redirectDevSignIn(page, a.email);
    await page.goto("/");
    await page.getByTestId("sign-in-dev").click();
    const privateList = page.getByText(first.name, { exact: true });
    await expect(privateList).toBeVisible();
    await page.waitForFunction(
      (name) =>
        Object.entries(localStorage).some(
          ([k, v]) => k.startsWith("workshop.query-cache.") && v.includes(name),
        ),
      first.name,
    );
    await page.getByTestId("open-settings").click();
    await page.getByTestId("sign-out").click();
    await page.getByRole("button", { name: "Sign out", exact: true }).last().click();
    await page.unrouteAll(); // Remove the first login rewrite before installing the next.
    await redirectDevSignIn(page, b.email);
    const held = Promise.withResolvers<void>();
    await page.route("**/v1/lists", async (route) => {
      await held.promise;
      await route.continue();
    });
    await page.getByTestId("sign-in-dev").click();
    await expect(page.getByTestId("open-settings")).toBeVisible();
    await expect(privateList).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("open-settings")).toBeVisible();
    await expect(privateList).toHaveCount(0);
    held.resolve();
    await expect(page.getByText(second.name, { exact: true })).toBeVisible();
    expect(
      await page.evaluate((name) => JSON.stringify(localStorage).includes(name), first.name),
    ).toBe(false);
  } finally {
    await Promise.all([cleanupScratchUser(a), cleanupScratchUser(b)]);
  }
});

test("another tab's sign-out and sign-in retire the first tab's lists", async ({
  page,
  context,
}) => {
  const a = await mintScratchUser("TabA");
  const b = await mintScratchUser("TabB");
  try {
    const first = await createScratchList(a, { name: "first-tab" });
    const second = await createScratchList(b, { name: "other-tab" });
    await disableAutoDevSignIn(context);
    await redirectDevSignIn(page, a.email);
    await page.goto("/");
    await page.getByTestId("sign-in-dev").click();
    await expect(page.getByText(first.name, { exact: true })).toBeVisible();

    const other = await context.newPage();
    await redirectDevSignIn(other, b.email);
    await other.goto("/");
    await expect(other.getByText(first.name, { exact: true })).toBeVisible();
    await other.getByTestId("open-settings").click();
    await other.getByTestId("sign-out").click();
    await other.getByRole("button", { name: "Sign out", exact: true }).last().click();
    await expect(page.getByTestId("sign-in-dev")).toBeVisible();
    await other.getByTestId("sign-in-dev").click();
    await expect(page.getByText(second.name, { exact: true })).toBeVisible();
    await expect(page.getByText(first.name, { exact: true })).toHaveCount(0);
    await other.close();
  } finally {
    await Promise.all([cleanupScratchUser(a), cleanupScratchUser(b)]);
  }
});
