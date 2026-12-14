import type { UploadFeedbackImageResponse } from "@workshop/shared/feedback";
import { describe, expect, it } from "vitest";
import {
  accountDraftsFor,
  type ImageDraft,
  makeAccountDrafts,
  makeTextDraft,
  trackImageUpload,
} from "./accountDrafts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const errorMessage = (reason: unknown) => `failed: ${String(reason)}`;

function startUpload(store: ImageDraft, preview = "blob:a") {
  const upload = deferred<UploadFeedbackImageResponse>();
  const settled = trackImageUpload(store, preview, upload.promise, errorMessage, 3);
  return { upload, settled };
}

describe("accountDraftsFor", () => {
  it("keeps every draft for the same account across screens", () => {
    const a = makeAccountDrafts("user-a");
    a.sheet.write("half a thought");
    a.reply("thread-1").write("a reply");
    a.inbox.setOffset("inbox", 420);
    const kept = accountDraftsFor(a, "user-a");
    expect(kept).toBe(a);
    expect(kept.sheet.read()).toBe("half a thought");
    expect(kept.reply("thread-1").read()).toBe("a reply");
    expect(kept.reply("thread-1")).toBe(a.reply("thread-1"));
    expect(kept.replyImages("thread-1")).toBe(a.replyImages("thread-1"));
    expect(kept.inbox.offset("inbox")).toBe(420);
  });

  it("starts another account, or signing out, from nothing", () => {
    const a = makeAccountDrafts("user-a");
    a.sheet.write("private");
    a.reply("thread-1").write("private reply");
    a.inbox.setOffset("inbox", 420);
    a.inbox.setBatch("inbox", []);
    for (const next of [accountDraftsFor(a, "user-b"), accountDraftsFor(a, null)]) {
      expect(next).not.toBe(a);
      expect(next.sheet.read()).toBe("");
      expect(next.reply("thread-1").read()).toBe("");
      expect(next.sheetImages.read().images).toEqual([]);
      expect(next.inbox.offset("inbox")).toBe(0);
      expect(next.inbox.batch("inbox")).toBeNull();
    }
  });

  it("does not hand the old drafts back when the first account returns", () => {
    const a = makeAccountDrafts("user-a");
    a.sheet.write("before");
    const again = accountDraftsFor(accountDraftsFor(a, "user-b"), "user-a");
    expect(again).not.toBe(a);
    expect(again.sheet.read()).toBe("");
  });
});

describe("an upload that outlives its account", () => {
  it("lands only in the draft it started in", async () => {
    const a = makeAccountDrafts("user-a");
    const { upload, settled } = startUpload(a.sheetImages);
    expect(a.sheetImages.read().images).toEqual([{ id: 1, previewUri: "blob:a", key: null }]);

    const b = accountDraftsFor(a, "user-b");
    upload.resolve({ key: "feedback/user-a/1.png", url: "https://img/a" });
    await settled;

    expect(a.sheetImages.read().images).toEqual([
      { id: 1, previewUri: "https://img/a", key: "feedback/user-a/1.png" },
    ]);
    expect(b.sheetImages.read().images).toEqual([]);
    expect(b.sheetImages.read().error).toBe("");
  });

  it("reports its failure only in the draft it started in", async () => {
    const a = makeAccountDrafts("user-a");
    const { upload, settled } = startUpload(a.replyImages("thread-1"));
    const b = accountDraftsFor(a, "user-b");
    const bImages = b.replyImages("thread-1");
    const bUpload = startUpload(bImages, "blob:b");

    upload.reject("boom");
    await settled;

    expect(a.replyImages("thread-1").read()).toMatchObject({ images: [], error: "failed: boom" });
    expect(bImages.read().error).toBe("");
    expect(bImages.read().images).toEqual([{ id: 1, previewUri: "blob:b", key: null }]);

    bUpload.upload.resolve({ key: "feedback/user-b/1.png", url: "" });
    await bUpload.settled;
    expect(bImages.read().images).toEqual([
      { id: 1, previewUri: "blob:b", key: "feedback/user-b/1.png" },
    ]);
  });
});

describe("trackImageUpload", () => {
  it("drops a duplicate of an image already attached", async () => {
    const store = makeAccountDrafts("user-a").sheetImages;
    const first = startUpload(store);
    first.upload.resolve({ key: "k", url: "" });
    await first.settled;
    const second = startUpload(store);
    second.upload.resolve({ key: "k", url: "" });
    await second.settled;
    expect(store.read().images.map((image) => image.key)).toEqual(["k"]);
  });

  it("ignores a failure for an image already removed", async () => {
    const store = makeAccountDrafts("user-a").sheetImages;
    const { upload, settled } = startUpload(store);
    store.clear();
    upload.reject("late");
    await settled;
    expect(store.read()).toMatchObject({ images: [], error: "" });
  });

  it("never shows more than the cap while uploads are out", () => {
    const store = makeAccountDrafts("user-a").sheetImages;
    for (const preview of ["1", "2", "3", "4"]) startUpload(store, preview);
    expect(store.read().images.map((image) => image.previewUri)).toEqual(["1", "2", "3"]);
  });
});

describe("makeTextDraft", () => {
  it("notifies subscribers until they leave", () => {
    const draft = makeTextDraft();
    const seen: string[] = [];
    const leave = draft.subscribe(() => seen.push(draft.read()));
    draft.write("a");
    leave();
    draft.write("b");
    expect(seen).toEqual(["a"]);
    expect(draft.read()).toBe("b");
  });
});
