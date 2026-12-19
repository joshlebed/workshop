import { openExternalUrl } from "@workshop/ui";
import { useEffect, useRef, useState } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { IconButton, PixelIcon, Text, tokens } from "../theme";

interface ViewerProps {
  photos: string[];
  index: number;
  select: (index: number | null) => void;
}

export function PhotoViewer({ photos, index, select }: ViewerProps) {
  const strip = useRef<ScrollViewInstance>(null);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState<string>();
  const touch = useRef<number | null>(null);
  const url = photos[index];
  const first = index === 0;
  const last = index === photos.length - 1;
  useEffect(() => {
    strip.current?.scrollTo({ x: Math.max(0, index * 60 + 30 - width / 2), animated: false });
  }, [width, index]);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const navigate = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && !first) select(index - 1);
      if (event.key === "ArrowRight" && !last) select(index + 1);
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [index, select, first, last]);

  if (!url) return null;
  return (
    <Modal
      supportedOrientations={["portrait", "portrait-upside-down", "landscape"]}
      visible
      animationType="fade"
      onRequestClose={() => select(null)}
    >
      <SafeAreaView style={styles.viewer}>
        <View style={styles.row}>
          <IconButton accessibilityLabel="Close photos" onPress={() => select(null)}>
            <PixelIcon name="close" color={tokens.text.primary} />
          </IconButton>
          <Text style={styles.title}>
            Photo {index + 1} of {photos.length}
          </Text>
          <IconButton accessibilityLabel="Open original" onPress={() => openExternalUrl(url)}>
            <PixelIcon name="external-link" color={tokens.text.primary} />
          </IconButton>
        </View>
        <View
          style={styles.stage}
          onTouchStart={({ nativeEvent: e }) => {
            touch.current = e.touches.length === 1 ? (e.touches[0]?.pageX ?? e.pageX) : null;
          }}
          onTouchEnd={({ nativeEvent: e }) => {
            if (touch.current === null) return;
            const distance = (e.changedTouches[0]?.pageX ?? e.pageX) - touch.current;
            touch.current = null;
            if (distance < -50 && !last) select(index + 1);
            if (distance > 50 && !first) select(index - 1);
          }}
        >
          {failed === url ? (
            <Text tone="secondary">Photo unavailable</Text>
          ) : (
            <Image
              key={url}
              source={{ uri: url }}
              resizeMode="contain"
              style={styles.photo}
              accessibilityIgnoresInvertColors
              accessibilityLabel={`Photo ${index + 1}`}
              onError={() => setFailed(url)}
            />
          )}
        </View>
        {photos.length > 1 && (
          <View style={styles.row}>
            <IconButton
              accessibilityLabel="Previous photo"
              disabled={first}
              onPress={() => select(index - 1)}
            >
              <PixelIcon name="chevron-left" color={tokens.text.primary} />
            </IconButton>
            <ScrollView
              horizontal
              ref={strip}
              showsHorizontalScrollIndicator={false}
              onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
              contentContainerStyle={styles.strip}
            >
              {photos.map((uri, i) => (
                <Pressable
                  key={uri}
                  accessibilityRole="button"
                  accessibilityLabel={`View photo ${i + 1}`}
                  accessibilityState={{ selected: i === index }}
                  style={[styles.frame, i === index && styles.selected]}
                  onPress={() => select(i)}
                >
                  <Image source={{ uri }} style={styles.photo} accessibilityIgnoresInvertColors />
                </Pressable>
              ))}
            </ScrollView>
            <IconButton
              accessibilityLabel="Next photo"
              disabled={last}
              onPress={() => select(index + 1)}
            >
              <PixelIcon name="chevron-right" color={tokens.text.primary} />
            </IconButton>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: tokens.bg.canvas },
  row: { flexDirection: "row", alignItems: "center", padding: 12, gap: 8 },
  title: { flex: 1, textAlign: "center" },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  photo: { width: "100%", height: "100%" },
  strip: { flexGrow: 1, justifyContent: "center", gap: 8 },
  frame: {
    width: 52,
    height: 52,
    padding: 2,
    borderWidth: tokens.bezel,
    borderColor: "transparent",
    borderRadius: tokens.radius.sm,
  },
  selected: { borderColor: tokens.neon.pink },
});
