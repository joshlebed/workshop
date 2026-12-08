import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { getItem, removeItem } from "@workshop/api-client/storage";
import { type Href, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Avatar, Text, tokens } from "../../../theme";
import { challengeLinkQueryKey, fetchChallengeLink } from "../../api/challengeLinkLanding";
import { signInContextLine } from "../../lib/challengeLanding";
import { localDateKey } from "../../lib/gameDate";
import { PENDING_CHALLENGE_LINK_TOKEN_KEY } from "../../lib/inviteStash";

/**
 * On the sign-in screen while a challenge link is stashed: "{name} challenged
 * you to {game}", with a way back to the preview. Renders nothing when no
 * link is stashed, while it loads, or when it fails; a dead link is dropped
 * from the stash so sign-in does not bounce back to it.
 */
export function SignInChallengeLine() {
  const router = useRouter();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getItem(PENDING_CHALLENGE_LINK_TOKEN_KEY)
      .then((value) => {
        if (live && value?.trim()) setLinkToken(value.trim());
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const [today] = useState(localDateKey);
  const query = useQuery({
    queryKey: challengeLinkQueryKey(linkToken ?? "", false, today),
    queryFn: () => fetchChallengeLink(linkToken ?? "", null, "sign-in", today),
    enabled: !!linkToken,
    retry: false,
  });
  const dead = query.error instanceof ApiError && query.error.status === 404;
  useEffect(() => {
    if (dead) removeItem(PENDING_CHALLENGE_LINK_TOKEN_KEY).catch(() => {});
  }, [dead]);

  const preview = query.data;
  if (!linkToken || !preview) return null;
  return (
    <View style={styles.row} testID="sign-in-challenge">
      <Avatar
        name={preview.challenger.displayName}
        imageUrl={userAvatarImageUrl(preview.challenger.userId, preview.challenger.avatarVersion)}
        size="md"
      />
      <View style={styles.text}>
        <Text variant="label" testID="sign-in-challenge-line">
          {signInContextLine(preview)}
        </Text>
        <Text
          variant="caption"
          tone="link"
          style={styles.link}
          accessibilityRole="link"
          onPress={() => router.replace(`/c/${encodeURIComponent(linkToken)}` as Href)}
          testID="sign-in-challenge-back"
        >
          See the challenge
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    maxWidth: 420,
    width: "100%",
    alignSelf: "center",
    paddingVertical: tokens.space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.default,
  },
  text: { flex: 1, gap: 2 },
  // Small pink text: the tint keeps it legible at caption size (DESIGN.md).
  link: { textDecorationLine: "underline", color: tokens.neon.pinkTint, alignSelf: "flex-start" },
});
