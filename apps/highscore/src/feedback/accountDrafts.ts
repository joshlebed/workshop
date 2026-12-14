// Everything the Feedback surfaces keep in memory for one signed-in account:
// the new-feedback sheet's text and images, reply drafts and their images per
// thread, and the admin inbox's scroll positions. `FeedbackProvider` holds one
// of these and swaps it for a fresh one when the account changes, so nothing
// typed or attached by one account can show up for another. Routes come and
// go above the provider, so a draft survives navigating away and back for the
// same account.
//
// A picker or upload can outlive the screen and even the account. Each one
// writes only to the store it started in, which is never the next account's.

import type { UploadFeedbackImageResponse } from "@workshop/shared/feedback";
import type { Report } from "@workshop/shared/feedbackDesk";

export function makeTextDraft() {
  let value = "";
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write(text: string) {
      value = text;
      for (const listener of listeners) listener();
    },
  };
}
export type TextDraft = ReturnType<typeof makeTextDraft>;

interface DraftImage {
  id: number;
  previewUri: string;
  /** Storage key once uploaded; null while the upload is out. */
  key: string | null;
}

function makeImageDraft() {
  let state = { images: [] as DraftImage[], picking: false, error: "" };
  let id = 0;
  const listeners = new Set<() => void>();
  function update(patch: Partial<typeof state>) {
    state = { ...state, ...patch };
    for (const notify of listeners) notify();
  }
  return {
    read: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    nextId: () => ++id,
    setImages: (change: (images: DraftImage[]) => DraftImage[]) =>
      update({ images: change(state.images) }),
    setPicking: (picking: boolean) => update({ picking }),
    setError: (error: string) => update({ error }),
    clear: () => update({ images: [], error: "" }),
  };
}
export type ImageDraft = ReturnType<typeof makeImageDraft>;

/**
 * Show one picked image at once and settle it in `store` when its upload
 * ends: the key on success, taken back out with `errorMessage(reason)` on
 * failure (unless it was already removed). Only ever touches `store`.
 */
export function trackImageUpload(
  store: ImageDraft,
  previewUri: string,
  upload: Promise<UploadFeedbackImageResponse>,
  errorMessage: (reason: unknown) => string,
  max: number,
): Promise<void> {
  const id = store.nextId();
  store.setImages((current) =>
    current.length >= max ? current : [...current, { id, previewUri, key: null }],
  );
  return upload.then(
    ({ key, url }) =>
      store.setImages((current) =>
        current.some((each) => each.key === key)
          ? current.filter((each) => each.id !== id)
          : current.map((each) =>
              each.id === id ? { ...each, key, previewUri: url || each.previewUri } : each,
            ),
      ),
    (reason) => {
      if (!store.read().images.some((image) => image.id === id)) return;
      store.setError("");
      store.setImages((current) => current.filter((image) => image.id !== id));
      store.setError(errorMessage(reason));
    },
  );
}

/** Most admin inbox views whose scroll position is remembered. */
const INBOX_OFFSETS = 50;

export function makeAccountDrafts(userId: string | null) {
  const replies = new Map<string, TextDraft>();
  const replyImages = new Map<string, ImageDraft>();
  const offsets = new Map<string, number>();
  let batch: { key: string; rows: Report[] } | null = null;
  return {
    userId,
    /** The new-feedback sheet. */
    sheet: makeTextDraft(),
    sheetImages: makeImageDraft(),
    /** A thread's reply text, made on first use. */
    reply(id: string): TextDraft {
      let draft = replies.get(id);
      if (!draft) {
        draft = makeTextDraft();
        replies.set(id, draft);
      }
      return draft;
    },
    /** A thread's reply images, made on first use. */
    replyImages(id: string): ImageDraft {
      let draft = replyImages.get(id);
      if (!draft) {
        draft = makeImageDraft();
        replyImages.set(id, draft);
      }
      return draft;
    },
    // URL pushes remount the focused admin screen on web. Restore the list
    // for the same search, without persisting private queries to disk.
    inbox: {
      offset: (key: string) => offsets.get(key) ?? 0,
      setOffset(key: string, y: number) {
        if (offsets.size >= INBOX_OFFSETS) offsets.delete(offsets.keys().next().value ?? "");
        offsets.set(key, y);
      },
      // Keep the original revisions when returning from a bulk tool.
      batch: (key: string) => (batch?.key === key ? batch.rows : null),
      setBatch(key: string, rows: Report[] | null) {
        batch = rows ? { key, rows } : null;
      },
    },
  };
}
export type AccountDrafts = ReturnType<typeof makeAccountDrafts>;

/** The same drafts for the same account; fresh, empty ones for any other. */
export function accountDraftsFor(current: AccountDrafts, userId: string | null): AccountDrafts {
  return current.userId === userId ? current : makeAccountDrafts(userId);
}
