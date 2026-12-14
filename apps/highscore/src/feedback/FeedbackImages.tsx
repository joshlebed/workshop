import { FEEDBACK_MAX_IMAGES } from "@workshop/shared/feedback";
import { useSyncExternalStore } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";
import { uploadFeedbackImage } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";
import { FEEDBACK_IMAGE_TOO_LARGE_MESSAGE, feedbackImageErrorMessage } from "../lib/feedback";
import { pickFeedbackImages } from "../lib/feedbackImagePicker";
import { PixelIcon, Text, tokens } from "../theme";

/** Side of an attached image's thumbnail in the sheet. */
const THUMB = 56;

interface DraftImage {
  id: number;
  previewUri: string;
  /** Storage key once uploaded; null while the upload is out. */
  key: string | null;
}

// A picker or upload can outlive the thread screen. Keep it bound to the
// original account and draft, even if the screen remounts before it finishes.
export function makeImageDraft() {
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

export function useFeedbackImages(store: ReturnType<typeof makeImageDraft>) {
  const { token } = useAuth();
  const { images, picking, error } = useSyncExternalStore(store.subscribe, store.read, store.read);
  const { setImages, setPicking, setError } = store;
  const removeImage = (id: number) => {
    setError("");
    setImages((current) => current.filter((image) => image.id !== id));
  };

  // Pick, show at once, upload each on its own. One that fails is taken back
  // out with a reason; the rest carry on.
  const addImages = async (files?: File[]) => {
    const room = FEEDBACK_MAX_IMAGES - store.read().images.length;
    if (store.read().picking || !token) return;
    if (room <= 0 || (files && files.length > room)) {
      setError(`Attach up to ${FEEDBACK_MAX_IMAGES} images per message.`);
      return;
    }
    if (files?.some((file) => !file.type.startsWith("image/"))) {
      setError("Only image files can be attached.");
      return;
    }
    setError("");
    setPicking(true);
    let picked: Awaited<ReturnType<typeof pickFeedbackImages>>;
    try {
      picked = await pickFeedbackImages(room, files);
    } catch {
      setError("Couldn't open your photos");
      return;
    } finally {
      setPicking(false);
    }
    if (picked.unreadable > 0) setError("Couldn’t open an image");
    if (picked.tooLarge > 0) {
      setError(FEEDBACK_IMAGE_TOO_LARGE_MESSAGE);
    }
    for (const image of picked.images) {
      const id = store.nextId();
      setImages((current) =>
        current.length >= FEEDBACK_MAX_IMAGES
          ? current
          : [...current, { id, previewUri: image.previewUri, key: null }],
      );
      uploadFeedbackImage(token, image.dataUrl).then(
        ({ key, url }) =>
          setImages((current) =>
            current.some((each) => each.key === key)
              ? current.filter((each) => each.id !== id)
              : current.map((each) =>
                  each.id === id ? { ...each, key, previewUri: url || each.previewUri } : each,
                ),
          ),
        (reason) => {
          if (!store.read().images.some((image) => image.id === id)) return;
          removeImage(id);
          setError(feedbackImageErrorMessage(reason));
        },
      );
    }
  };

  return {
    images,
    error,
    picking,
    addImages,
    removeImage,
    clear: store.clear,
    busy: picking || images.some((image) => !image.key),
    imageKeys: images.flatMap((image) => (image.key ? [image.key] : [])),
  };
}

export type FeedbackImages = ReturnType<typeof useFeedbackImages>;

export function DraftThumbnails({
  attachments,
  disabled,
}: {
  attachments: FeedbackImages;
  disabled: boolean;
}) {
  const { images, error, removeImage } = attachments;
  return (
    <>
      {error && (
        <Text variant="label" tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      )}
      {images.length > 0 && (
        <View style={styles.images} testID="feedback-images">
          {images.map((image, index) => (
            <View key={image.id} style={styles.thumb}>
              <Image
                source={{ uri: image.previewUri }}
                style={[styles.thumbImage, image.key === null && styles.thumbUploading]}
                accessibilityIgnoresInvertColors
              />
              {image.key === null ? (
                <View style={styles.thumbSpinner}>
                  <ActivityIndicator size="small" color={tokens.text.primary} />
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove image ${index + 1}`}
                onPress={() => removeImage(image.id)}
                disabled={disabled}
                hitSlop={8}
                style={styles.thumbRemove}
                testID="feedback-image-remove"
              >
                <PixelIcon name="close" size={16} color={tokens.text.primary} />
              </Pressable>
            </View>
          ))}
          <Text variant="caption" tone="secondary" style={styles.count}>
            {images.length} / {FEEDBACK_MAX_IMAGES}
          </Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  images: { flexDirection: "row", gap: tokens.space.md, paddingTop: tokens.space.xs },
  count: { marginLeft: "auto", alignSelf: "center" },
  thumb: { width: THUMB, height: THUMB },
  thumbImage: {
    width: THUMB,
    height: THUMB,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  thumbUploading: { opacity: 0.4 },
  thumbSpinner: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  thumbRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.elevated,
  },
});
