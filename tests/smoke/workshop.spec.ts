import { createScratchList } from "../e2e/helpers";
import {
  api,
  assertSameDatabase,
  deleteScratchUsers,
  expect,
  mintScratchUser,
  newSignedInContext,
  type ScratchUser,
  signIn,
  snap,
  sql,
  test,
} from "./support";

// Workshop.dev browser smoke: a scratch user's list loads and takes an item
// through the real add surface, and a second scratch user accepts the
// owner's share link and becomes a member. `pnpm smoke workshop`.

test("a scratch list loads and saves an item added in the browser", async ({ page }, testInfo) => {
  const users: ScratchUser[] = [];
  try {
    const owner = await mintScratchUser("Workshop Owner", "workshop");
    users.push(owner);
    await assertSameDatabase(owner);
    const list = await createScratchList(owner, { name: "items" });

    await signIn(page, owner);
    await page.goto("/");
    await expect(page.getByText(list.name).first()).toBeVisible();
    await page.goto(`/list/${list.id}`);
    await expect(page.getByTestId("list-detail-name")).toHaveText(list.name);

    const title = `Smoke item ${Date.now()}`;
    // An empty list offers its own Add button (no FAB until there are items).
    await page.getByTestId("list-detail-empty-add").click();
    await page.getByTestId("add-item-title").fill(title);
    await page.getByTestId("add-item-title").press("Enter");
    await expect(page.getByTestId("add-item-added")).toContainText(title);
    await page.getByTestId("add-item-cancel").click();
    await expect(page.locator('[data-testid^="item-title-"]', { hasText: title })).toBeVisible();
    await snap(page, testInfo, "workshop-list-item");

    // Exactly one row reached the database.
    const rows = await sql<{ n: number }>(
      "select count(*)::int as n from items where list_id = $1 and title = $2 and archived_at is null",
      [list.id, title],
    );
    expect(rows[0]?.n).toBe(1);
  } finally {
    await deleteScratchUsers(users);
  }
});

test("a signed-in guest accepts a share-link invite and joins the list", async ({
  browser,
  pageErrors,
}, testInfo) => {
  const users: ScratchUser[] = [];
  try {
    const owner = await mintScratchUser("Workshop Inviter", "workshop");
    users.push(owner);
    const guest = await mintScratchUser("Workshop Guest", "workshop");
    users.push(guest);
    const list = await createScratchList(owner, { name: "invite" });
    const share = await api<{ shareSlug: string; shareVisibility: string }>(
      owner,
      "PATCH",
      `/v1/lists/${list.id}/share`,
      { visibility: "join" },
    );
    expect(share.shareVisibility).toBe("join");

    const guestContext = await newSignedInContext(browser, guest, pageErrors);
    try {
      const guestPage = await guestContext.newPage();
      await guestPage.goto(`/l/${share.shareSlug}`);
      await expect(guestPage.getByTestId("list-landing-name")).toContainText(list.name);
      await snap(guestPage, testInfo, "workshop-invite-landing");
      await guestPage.getByTestId("list-landing-join").click();
      await guestPage.waitForURL(new RegExp(`/list/${list.id}$`));
      await expect(guestPage.getByTestId("list-detail-name")).toHaveText(list.name);
      await snap(guestPage, testInfo, "workshop-invite-joined");
    } finally {
      await guestContext.close();
    }

    const { lists } = await api<{ lists: { id: string; role: string }[] }>(
      guest,
      "GET",
      "/v1/lists",
    );
    expect(lists.filter((l) => l.id === list.id).map((l) => l.role)).toEqual(["member"]);
  } finally {
    await deleteScratchUsers(users);
  }
});
