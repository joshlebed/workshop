import { randomUUID } from "node:crypto";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { imageRoutes } from "./images.js";
import { publicUserRoutes } from "./users.js";

const owner = "00000000-0000-4000-8000-000000000021";
const key = `avatars/${owner}/0123456789abcdef.png`;
const version = "ab12cd34";
const select = vi.fn(async () => [{ key, version }]);
const picture = Buffer.from([1, 2, 3]);

vi.mock("../../db/client.js", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: select }) }) }),
  }),
}));

describe("avatars from the private S3 bucket", () => {
  const send = vi.spyOn(S3Client.prototype, "send");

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
  });

  beforeEach(() => {
    send.mockReset();
    send.mockImplementation(async () => ({
      Body: { transformToByteArray: async () => new Uint8Array(picture) },
    }));
  });

  afterAll(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  // A redirect to a signed URL gives the picture a new address every time, so
  // no phone ever finds it in its cache.
  it("sends the bytes from both stable URLs, cacheable for good, with no redirect", async () => {
    for (const res of [
      await imageRoutes.request(`/${key}`),
      await publicUserRoutes.request(`/${owner}/avatar?v=${version}`),
    ]) {
      expect(res.status).toBe(200);
      expect(res.headers.has("location")).toBe(false);
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(Buffer.from(await res.arrayBuffer())).toEqual(picture);
    }
    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command?.input).toEqual({ Bucket: "test-images", Key: `small/${key}` });
  });

  it("keeps the bare and stale URLs fresh for only a minute", async () => {
    for (const suffix of ["", "?v=old"]) {
      const res = await publicUserRoutes.request(`/${owner}/avatar${suffix}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("max-age=60");
      expect(res.headers.get("etag")).toBe(`"${version}"`);
    }
  });

  it("never reads other bucket paths or another user's avatar key", async () => {
    for (const path of ["/state/play-reminder-slots.json", `/avatars/${owner}/bad.png`]) {
      expect((await imageRoutes.request(path)).status).toBe(404);
    }
    select.mockResolvedValueOnce([{ key: key.replace("0021", "0022"), version }]);
    expect((await publicUserRoutes.request(`/${owner}/avatar`)).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });
});
