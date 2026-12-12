import { randomUUID } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { imageRoutes } from "./images.js";
import { publicUserRoutes } from "./users.js";

const owner = "00000000-0000-4000-8000-000000000021";
const key = `avatars/${owner}/0123456789abcdef.png`;
const version = "ab12cd34";
const select = vi.fn(async () => [{ key, version }]);

vi.mock("../../db/client.js", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: select }) }) }),
  }),
}));

describe("private S3 avatar downloads", () => {
  beforeAll(() => {
    vi.stubEnv("STAGE", "local");
    vi.stubEnv("DATABASE_URL", "postgres://test");
    vi.stubEnv("SESSION_SECRET", randomUUID());
    vi.stubEnv("IMAGE_BUCKET", "test-images");
    vi.stubEnv("IMAGE_S3_ENDPOINT", "http://localhost:9000");
    vi.stubEnv("AWS_REGION", "us-east-1");
    vi.stubEnv("AWS_PROFILE", undefined);
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", randomUUID());
    vi.spyOn(S3Client.prototype, "send").mockRejectedValue(new Error("Unexpected S3 round trip"));
  });

  afterAll(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("redirects both stable URLs to one signed object without fetching bytes", async () => {
    for (const res of [
      await imageRoutes.request(`/${key}`),
      await publicUserRoutes.request(`/${owner}/avatar?v=${version}`),
    ]) {
      expect(res.status).toBe(302);
      expect(await res.text()).toBe("");
      expect(res.headers.get("cache-control")).toBe("private, max-age=300");
      const target = new URL(res.headers.get("location") ?? "");
      expect(target.pathname).toBe(`/test-images/${key}`);
      expect(target.searchParams.has("X-Amz-Signature")).toBe(true);
      expect(target.searchParams.get("X-Amz-Expires")).toBe("900");
      expect(target.searchParams.get("response-cache-control")).toContain("immutable");
    }
    expect(S3Client.prototype.send).not.toHaveBeenCalled();
  });

  it("limits the bare and stale redirects to a minute", async () => {
    for (const suffix of ["", "?v=old"]) {
      const res = await publicUserRoutes.request(`/${owner}/avatar${suffix}`);
      expect(res.status).toBe(302);
      expect(res.headers.get("cache-control")).toBe("private, max-age=60");
    }
  });

  it("never signs other bucket paths or another user's avatar key", async () => {
    for (const path of ["/state/play-reminder-slots.json", `/avatars/${owner}/bad.png`]) {
      const res = await imageRoutes.request(path);
      expect(res.status).toBe(404);
      expect(res.headers.has("location")).toBe(false);
    }
    select.mockResolvedValueOnce([{ key: key.replace("0021", "0022"), version }]);
    expect((await publicUserRoutes.request(`/${owner}/avatar`)).status).toBe(404);
  });
});
