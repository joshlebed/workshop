import { readFileSync } from "node:fs";
import { api, expect, mintScratchUser, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("profile recovers from an unreadable image and saves a large photo", async ({ page }) => {
  const viewer = await mintScratchUser("Photo");
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    await page.goto(`${highscore}/profile`);
    await page.getByTestId("you-edit-profile").click();

    async function pick() {
      const chooser = page.waitForEvent("filechooser");
      await page.getByTestId("profile-photo-pick").click();
      return chooser;
    }
    await (await pick()).setFiles({
      name: "broken.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("unreadable"),
    });
    await expect(page.getByTestId("profile-save-error")).toContainText("Try a different photo");
    await expect(page.getByTestId("profile-photo-remove")).toHaveCount(0);

    // This 2.5 MB PNG exceeds the API limit before base64 encoding.
    await (await pick()).setFiles(
      "apps/workshop/assets/Workshop.dev.icon/Assets/3dicons-tools-front-color.png",
    );
    await expect(page.getByTestId("profile-photo-remove")).toBeVisible();
    await expect(page.getByTestId("profile-save-error")).toHaveCount(0);
    await page.getByTestId("profile-save").click();
    await expect(page.getByTestId("you-identity")).toBeVisible();
    await page.reload();
    const photo = page.getByTestId("you-avatar").locator("img");
    // The API sends pictures at the largest size an app draws (AVATAR_EDGE).
    await expect(photo).toHaveJSProperty("naturalWidth", 264);
    await expect(photo).toHaveJSProperty("naturalHeight", 264);
  } finally {
    await api(viewer, "DELETE", "/v1/users/me");
  }
});

test("feedback keeps valid attachments when another image is unreadable", async ({ page }) => {
  const viewer = await mintScratchUser("FeedbackImage");
  try {
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    await page.goto(`${highscore}/profile`);
    await page.getByTestId("send-feedback").click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByTestId("feedback-add-image").click();
    const upload = page.waitForResponse(
      (response) =>
        response.url().endsWith("/v1/feedback/images") && response.request().method() === "POST",
    );
    await (await chooser).setFiles([
      { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("bad image") },
      {
        name: "large.png",
        mimeType: "image/png",
        buffer: readFileSync(
          "apps/workshop/assets/Workshop.dev.icon/Assets/3dicons-tools-front-color.png",
        ),
      },
    ]);
    expect((await upload).status()).toBe(201);
    await expect(page.getByTestId("feedback-images").locator("img")).toHaveJSProperty(
      "naturalWidth",
      2000,
    );
    await expect(page.getByTestId("feedback-image-remove")).toHaveCount(1);
  } finally {
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
