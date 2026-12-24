import { StyleSheet, View } from "react-native";
import { PixelIcon, Text, tokens } from "../../theme";

// A friend's note is an invitation to reply. A bare score stays quiet until
// someone replies. Older servers and pending scores have no count.
export function showReplyIndicator(
  count: number | undefined,
  note: string | null | undefined,
  isMe: boolean,
) {
  return count != null && (count > 0 || (!!note && !isMe));
}

export function replyActionLabel(name: string, isMe: boolean, count: number) {
  const subject = isMe ? "your score" : `${name}’s score`;
  return count
    ? `${count} ${count === 1 ? "reply" : "replies"} on ${subject}`
    : `Reply to ${subject}`;
}

export function ReplyIndicator({ count, testID }: { count: number; testID: string }) {
  return (
    <View style={styles.indicator} testID={testID}>
      <PixelIcon
        name="message"
        size={16}
        color={count ? tokens.neon.pinkTint : tokens.text.secondary}
      />
      {count ? (
        <Text variant="label" style={styles.replyCount}>
          {count}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  indicator: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
  replyCount: { color: tokens.neon.pinkTint },
});
