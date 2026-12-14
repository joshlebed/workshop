import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { memo, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { BrandIcon } from "../components/BrandIcon";
import { Avatar, PixelIcon, Text, tokens } from "../theme";
import { teamAuthorName } from "./threads";
import { clock, dayLabel, type timeline } from "./timeline";

type Row = ReturnType<typeof timeline>["rows"][number];

interface Props {
  row: Row;
  admin: boolean;
  player: { id: string; displayName: string | null };
  highlighted: boolean;
  openPhoto: (index: number) => void;
  testID: string;
}

function Tile({ uri, index, open }: { uri: string; index: number; open: () => void }) {
  const [failed, setFailed] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open image ${index + 1}`}
      onPress={open}
      style={({ pressed }) => [styles.tile, pressed && { opacity: 0.75 }]}
    >
      {failed ? (
        <Text tone="secondary" variant="caption">
          Image unavailable
        </Text>
      ) : (
        <Image
          source={{ uri }}
          resizeMode="contain"
          style={styles.image}
          accessibilityIgnoresInvertColors
          onError={() => setFailed(true)}
        />
      )}
    </Pressable>
  );
}

export const Bubble = memo(function Bubble({
  row,
  admin,
  player,
  highlighted,
  openPhoto,
  testID,
}: Props) {
  const { message, date, day, start, end, offset } = row;
  const { body, fromAdmin, images } = message;
  const mine = fromAdmin === admin;

  const hasPhotos = !!images?.length;
  return (
    <View testID={testID}>
      {day && (
        <View style={styles.day}>
          <View style={styles.line} />
          <Text variant="label" tone="secondary">
            {dayLabel(date)}
          </Text>
          <View style={styles.line} />
        </View>
      )}
      <View style={[styles.message, start && !day && styles.gap, mine && styles.mine]}>
        {!mine && (
          <View style={styles.avatar}>
            {end &&
              (fromAdmin ? (
                <BrandIcon size={32} />
              ) : (
                <Avatar name={player.displayName} imageUrl={userAvatarImageUrl(player.id)} />
              ))}
          </View>
        )}
        <View style={[styles.stack, mine && styles.alignRight]}>
          <View
            style={[
              styles.bubble,
              mine && styles.outgoing,
              hasPhotos && styles.withPhotos,
              highlighted && styles.highlight,
            ]}
          >
            {hasPhotos && (
              <View style={[styles.photos, images.length === 1 && styles.single]}>
                {images.map((uri, i) => (
                  <Tile key={uri} uri={uri} index={i} open={() => openPhoto(offset + i)} />
                ))}
              </View>
            )}
            {body || !hasPhotos ? (
              <Text selectable style={styles.prose} tone={body ? "primary" : "secondary"}>
                {body || "Image unavailable"}
              </Text>
            ) : null}
            {end && <View style={[styles.tail, mine ? styles.right : styles.left]} />}
          </View>
          {end && (
            <View style={styles.stamp}>
              {fromAdmin && (
                <Text
                  variant="caption"
                  tone="secondary"
                  numberOfLines={1}
                  style={{ flexShrink: 1 }}
                >
                  {teamAuthorName(message.adminName)} ·
                </Text>
              )}
              <Text variant="caption" tone="secondary">
                {clock(date)}
              </Text>
              {mine && (
                <View accessible accessibilityLabel="Sent">
                  <PixelIcon name="check" size={16} color={tokens.neon.pinkTint} />
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  day: { flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 14, marginTop: 10 },
  line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: tokens.border.subtle },
  message: { flexDirection: "row", gap: 10, alignItems: "flex-end" },
  gap: { marginTop: 10 },
  mine: { justifyContent: "flex-end" },
  avatar: { width: 32, marginBottom: 20 },
  stack: { maxWidth: "84%", alignItems: "flex-start", gap: 4 },
  alignRight: { alignItems: "flex-end" },
  bubble: {
    maxWidth: "100%",
    backgroundColor: tokens.bg.elevated,
    borderRadius: tokens.radius.md,
    borderWidth: tokens.bezel,
    borderColor: "transparent",
  },
  outgoing: { backgroundColor: tokens.neon.pinkGlow },
  tail: { position: "absolute", bottom: 2, width: 6, height: 6 },
  left: { left: -8, backgroundColor: tokens.bg.elevated },
  right: { right: -8, backgroundColor: tokens.neon.pinkGlow },
  highlight: { borderColor: tokens.neon.pink },
  prose: { paddingHorizontal: 11, paddingVertical: 8, maxWidth: 500 },
  withPhotos: { width: 326, padding: 2 },
  photos: { flexDirection: "row", gap: 3, height: 116 },
  single: { height: 184 },
  tile: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
    overflow: "hidden",
    backgroundColor: tokens.bg.surface,
  },
  image: { width: "100%", height: "100%" },
  stamp: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "100%" },
});
