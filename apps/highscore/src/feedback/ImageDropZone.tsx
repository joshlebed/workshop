import { type ReactNode, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View, type ViewInstance, type ViewStyle } from "react-native";
import { Text, tokens } from "../theme";
import type { FeedbackImages } from "./FeedbackImages";

// Bind to this composer only. A search field, private note or second mounted
// screen must never receive clipboard images on behalf of a different thread.
export function ImageDropZone({
  children,
  style,
  attachments,
}: {
  children: ReactNode;
  style: ViewStyle;
  attachments: FeedbackImages | undefined;
}) {
  const ref = useRef<ViewInstance>(null);
  const [over, setOver] = useState(false);
  const addImages = attachments?.addImages;
  useEffect(() => {
    const host = ref.current;
    if (Platform.OS !== "web" || !(host instanceof HTMLElement) || !addImages) return;
    function paste(e: ClipboardEvent) {
      const images = Array.from(e.clipboardData?.files ?? []).filter((file) =>
        file.type.startsWith("image/"),
      );
      if (!images.length) return;
      e.preventDefault();
      void addImages?.(images);
    }
    function drag(e: DragEvent) {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      setOver(true);
    }
    function leave(e: DragEvent) {
      if (
        e.relatedTarget instanceof Node &&
        host instanceof HTMLElement &&
        host.contains(e.relatedTarget)
      )
        return;
      setOver(false);
    }
    function drop(e: DragEvent) {
      setOver(false);
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      void addImages?.(Array.from(e.dataTransfer.files));
    }
    host.addEventListener("paste", paste);
    host.addEventListener("dragover", drag);
    host.addEventListener("dragleave", leave);
    host.addEventListener("drop", drop);
    return () => {
      host.removeEventListener("paste", paste);
      host.removeEventListener("dragover", drag);
      host.removeEventListener("dragleave", leave);
      host.removeEventListener("drop", drop);
    };
  }, [addImages]);
  return (
    <View ref={ref} style={style} collapsable={false}>
      {children}
      {over && attachments && (
        <View pointerEvents="none" style={styles.target}>
          <Text variant="heading">Drop photos here</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  target: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.bg.raised,
    borderColor: tokens.neon.pink,
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.md,
  },
});
