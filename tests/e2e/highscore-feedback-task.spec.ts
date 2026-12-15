import { expect, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("Link task offers paste or a one-tap launch with a blank instruction", async ({ page }) => {
  // Operator-only actions. Use a fake session and fulfill every API call inside
  // the browser so this can never dispatch a task or touch real feedback.
  await seedSession(page, "synthetic-session");
  await page.setViewportSize({ width: 390, height: 780 });
  const now = new Date().toISOString();
  const report = {
    id: "11111111-1111-4111-8111-111111111111",
    user: { id: "player", displayName: "Sample player", email: null },
    body: "The recap is missing points.",
    createdAt: now,
    state: "open",
    waitingSince: now,
    activity: now,
    images: [],
    topics: [],
    warnings: ["Review this report"],
  };
  const launches: unknown[] = [];
  await page.route("**/v1/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split("/v1/")[1];
    if (path?.startsWith("auth/")) {
      return route.fulfill({
        json: {
          user: {
            id: "operator",
            displayName: "Operator",
            email: null,
            isAdmin: true,
            avatarUrl: null,
            letterboxdUsername: null,
            createdAt: now,
            updatedAt: now,
          },
          token: "synthetic-session",
          needsDisplayName: false,
        },
      });
    }
    switch (path) {
      case "admin/feedback-desk":
        return route.fulfill({
          json: { items: [report], next: null, counts: { inbox: 1, playerLast: 1 } },
        });
      case `admin/feedback-desk/thread/${report.id}`:
        return route.fulfill({ json: { item: report, report, related: [], moreRelated: false } });
      case "admin/feedback-desk/selection":
        return route.fulfill({
          json: { reports: [report], tasks: [], pendingBuilds: [], buildAvailable: true },
        });
      case "admin/feedback-desk/tasks":
        return route.fulfill({ json: [] });
      case "admin/feedback/builds":
        launches.push(request.postDataJSON());
        return route.fulfill({
          json: { buildId: "sample", taskUrl: "https://niteshift.dev/t/task_example" },
        });
      default:
        return route.fulfill({ json: {} });
    }
  });
  const openThread = () => page.goto(`${highscore}/admin?tab=feedback&feedbackId=${report.id}`);
  const link = page.getByRole("button", { name: "Link task", exact: true });
  const start = page.getByRole("button", { name: "Start new task" });
  await openThread();
  await link.click();
  await expect(page.getByText("Review this report")).toBeVisible();
  await expect(start).toBeInViewport();
  await page
    .getByPlaceholder("Paste a task link or ID")
    .fill("https://niteshift.dev/t/task_example");
  await expect(link).toBeEnabled();
  await expect(start).toBeHidden();

  await openThread();
  await link.click();
  expect(launches).toEqual([]);
  await start.click();
  await expect(page.getByRole("button", { name: "Open the task" })).toBeVisible();
  expect(launches).toEqual([
    {
      feedbackIds: [report.id],
      intent: "fix",
      comment: expect.stringContaining("open a PR"),
      requestKey: expect.any(String),
    },
  ]);
});
