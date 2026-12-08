// The step after a challenge link made a friendship: that friend's friends,
// each with Request (a directed friend request; the row flips to "Requested",
// or "Friends" when they had already asked). Skip / Continue pinned at the
// bottom. Skipped entirely — `onDone` at once — when there is nobody to list or
// the list fails to load. Lifted from PR #648's people step; no games step
// follows it (docs/highscore-pokes-v2.md → "The new-account flow").

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { fetchMutuals, sendFriendRequest } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { haptics } from "@workshop/ui";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, Text, tokens, useToast } from "../../../theme";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import { alsoFriendsWithLine } from "../../lib/challengeLanding";
import { mutualsVia } from "../../lib/mutualsVia";
import { Centered, PersonHead, PinnedPage } from "./parts";

interface Friend {
  userId: string;
  displayName: string | null;
  avatarVersion?: string | null;
}

export function FriendsOfFriendStep({
  friend,
  token,
  onDone,
}: {
  friend: Friend;
  token: string | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const openProfile = useOpenProfile();
  const { showToast } = useToast();
  const [requesting, setRequesting] = useState<string[]>([]);
  const [requested, setRequested] = useState<{ userId: string; pending: boolean }[]>([]);
  const name = friend.displayName?.trim() || "your friend";

  // The friendship just formed, so the mutuals feed now holds this friend's
  // circle (plus older friends' circles, which `mutualsVia` filters out).
  const mutualsQuery = useQuery({
    queryKey: queryKeys.friends.mutuals,
    queryFn: () => fetchMutuals(token),
    staleTime: 0,
    retry: false,
  });
  const people = mutualsQuery.data ? mutualsVia(mutualsQuery.data.mutuals, friend.userId) : null;
  const nobody = mutualsQuery.isError || (people !== null && people.length === 0);

  // Nobody to list, or the list failed: this step does not appear.
  const skippedRef = useRef(false);
  useEffect(() => {
    if (!nobody || skippedRef.current) return;
    skippedRef.current = true;
    onDone();
  }, [nobody, onDone]);

  const request = useMutation({
    mutationFn: (userId: string) => sendFriendRequest(userId, token),
    onMutate: (userId) => setRequesting((ids) => [...ids, userId]),
    onSuccess: (data, userId) => {
      haptics.medium();
      setRequested((all) => [...all, { userId, pending: data.status !== "accepted" }]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.friends.requests });
    },
    onError: (e) =>
      showToast({ message: errorMessage(e, "Couldn't send the request"), tone: "danger" }),
    onSettled: (_d, _e, userId) => setRequesting((ids) => ids.filter((id) => id !== userId)),
  });

  if (!people || people.length === 0) {
    return (
      <Centered testID="challenge-friends-loading">
        <ActivityIndicator color={tokens.accent.default} />
      </Centered>
    );
  }

  return (
    <PinnedPage
      testID="challenge-friends"
      footer={
        <Button
          label={requested.length > 0 ? "Continue" : "Skip"}
          variant={requested.length > 0 ? "primary" : "secondary"}
          onPress={onDone}
          testID="challenge-friends-continue"
        />
      }
    >
      <PersonHead
        person={friend}
        title={`You're friends with ${name}`}
        line={`Add any of ${name}'s friends you know. They'll get a friend request.`}
        onPress={() => openProfile(friend.userId)}
        testID="challenge-friends-head"
      />
      <View>
        {people.map((person) => {
          const personName = person.displayName?.trim() || "Someone";
          const busy = requesting.includes(person.userId);
          const line = alsoFriendsWithLine(person, friend.userId);
          const sent = requested.find((r) => r.userId === person.userId);
          return (
            <View
              key={person.userId}
              style={styles.personRow}
              testID={`challenge-friends-person-${person.userId}`}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View ${personName}'s profile`}
                onPress={() => openProfile(person.userId)}
                style={({ pressed }) => [styles.personIdentity, pressed && styles.pressed]}
              >
                <Avatar
                  name={person.displayName}
                  imageUrl={userAvatarImageUrl(person.userId)}
                  size="md"
                />
                <View style={styles.personText}>
                  <Text variant="heading" numberOfLines={1}>
                    {personName}
                  </Text>
                  {line ? (
                    <Text variant="caption" tone="muted" numberOfLines={1}>
                      {line}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
              {sent ? (
                <Text
                  variant="label"
                  tone="muted"
                  style={styles.requested}
                  testID={`challenge-friends-requested-${person.userId}`}
                >
                  {sent.pending ? "Requested" : "Friends"}
                </Text>
              ) : (
                <Button
                  label="Request"
                  variant="secondary"
                  loading={busy}
                  disabled={busy}
                  onPress={() => request.mutate(person.userId)}
                  accessibilityLabel={`Send ${personName} a friend request`}
                  testID={`challenge-friends-request-${person.userId}`}
                />
              )}
            </View>
          );
        })}
      </View>
    </PinnedPage>
  );
}

const styles = StyleSheet.create({
  personRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingVertical: tokens.space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  personIdentity: { flex: 1, flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  personText: { flex: 1, gap: 2 },
  pressed: { opacity: 0.6 },
  requested: { paddingHorizontal: tokens.space.sm },
});
