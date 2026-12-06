// Shared tail of both link flows — friend invite (`/friends/accept/:token`)
// and play link (`/g/:token`). Once the friendship exists:
//   1. The new friend's friends the viewer isn't connected to yet
//      (`GET /v1/friends/mutuals`, filtered to those this friend vouches
//      for). Add = a directed request. Skipped when there are none.
//   2. Games — ranked across the new friend plus everyone just requested
//      (`GET /v1/games/discovery?users=…`), one-tap add / Add all.
// One component so the two links converge on the same onboarding; the
// screens own only their own preview + accept step.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { fetchMutuals, sendFriendRequest } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { MutualSummary } from "@workshop/shared/friends";
import type { DiscoveryGame } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, Text, tokens, useToast } from "../../../theme";
import { addGame, fetchGameDiscovery } from "../../api/games";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import { localDateKey } from "../../lib/gameDate";
import { alsoFriendsWithLine, mutualsVia } from "../../lib/mutualsVia";
import { postAcceptGamesCopy } from "../../lib/postAcceptGamesCopy";
import { FriendGameSuggestions } from "../games/FriendGameSuggestions";
import { Centered, StepScreen } from "./layout";

interface Friend {
  userId: string;
  displayName: string | null;
}

export function PostAcceptPicker({
  friend,
  token,
  onDone,
}: {
  friend: Friend;
  token: string | null;
  onDone: () => void;
}) {
  const [step, setStep] = useState<"people" | "games">("people");
  // People requested in this session — they join the games ranking below.
  const [requested, setRequested] = useState<string[]>([]);

  // The friendship just formed, so the mutuals feed is this friend's circle
  // (plus any older friends' circles, which `mutualsVia` filters out).
  const mutualsQuery = useQuery({
    queryKey: queryKeys.friends.mutuals,
    queryFn: () => fetchMutuals(token),
    enabled: step === "people",
    staleTime: 0,
  });
  const people = mutualsQuery.data ? mutualsVia(mutualsQuery.data.mutuals, friend.userId) : null;

  if (step === "people" && mutualsQuery.isLoading) {
    return (
      <Centered testID="friend-accept-loading">
        <ActivityIndicator color={tokens.accent.default} />
      </Centered>
    );
  }
  // Nobody to offer (or the feed failed) → straight to games.
  if (step === "people" && people && people.length > 0) {
    return (
      <PeopleStep
        friend={friend}
        people={people}
        token={token}
        requested={requested}
        onRequested={(id) => setRequested((ids) => (ids.includes(id) ? ids : [...ids, id]))}
        onContinue={() => setStep("games")}
      />
    );
  }
  return <GamesStep friend={friend} token={token} requested={requested} onDone={onDone} />;
}

/**
 * Step 1 — the new friend's friends. Each Add sends a directed request (they
 * still have to accept); the row then reads "Requested".
 */
function PeopleStep({
  friend,
  people,
  token,
  requested,
  onRequested,
  onContinue,
}: {
  friend: Friend;
  people: MutualSummary[];
  token: string | null;
  requested: string[];
  onRequested: (userId: string) => void;
  onContinue: () => void;
}) {
  const queryClient = useQueryClient();
  const openProfile = useOpenProfile();
  const { showToast } = useToast();
  const [requesting, setRequesting] = useState<string[]>([]);
  const name = friend.displayName?.trim() || "your friend";

  const request = useMutation({
    mutationFn: (userId: string) => sendFriendRequest(userId, token),
    onMutate: (userId) => setRequesting((ids) => [...ids, userId]),
    onSuccess: (_data, userId) => {
      haptics.medium();
      onRequested(userId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.friends.requests });
    },
    onError: (e) =>
      showToast({ message: errorMessage(e, "Couldn't send the request"), tone: "danger" }),
    onSettled: (_d, _e, userId) => setRequesting((ids) => ids.filter((id) => id !== userId)),
  });

  return (
    <StepScreen
      friend={friend}
      caption={`Add any of ${name}'s friends you know. They'll get a friend request.`}
      testID="friend-accept-people"
      footer={
        <Button
          label={requested.length > 0 ? "Continue" : "Skip"}
          variant={requested.length > 0 ? "primary" : "secondary"}
          onPress={onContinue}
          testID="friend-accept-people-continue"
        />
      }
    >
      <View>
        {people.map((person) => {
          const personName = person.displayName?.trim() || "Someone";
          const busy = requesting.includes(person.userId);
          const line = alsoFriendsWithLine(person, friend.userId);
          return (
            <View
              key={person.userId}
              style={styles.personRow}
              testID={`friend-accept-person-${person.userId}`}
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
              {requested.includes(person.userId) ? (
                <Text
                  variant="label"
                  tone="muted"
                  style={styles.requested}
                  testID={`friend-accept-requested-${person.userId}`}
                >
                  Requested
                </Text>
              ) : (
                <Button
                  label="Add"
                  variant="secondary"
                  loading={busy}
                  disabled={busy}
                  onPress={() => request.mutate(person.userId)}
                  accessibilityLabel={`Add ${personName}`}
                  testID={`friend-accept-person-add-${person.userId}`}
                />
              )}
            </View>
          );
        })}
      </View>
    </StepScreen>
  );
}

/**
 * Step 2 — games to add, ranked across the new friend and everyone just
 * requested. Always skippable; every exit lands on the Games home.
 */
function GamesStep({
  friend,
  token,
  requested,
  onDone,
}: {
  friend: Friend;
  token: string | null;
  requested: string[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [adding, setAdding] = useState<string[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const name = friend.displayName?.trim() || "Your friend";
  const across = requested.length > 0;
  const userIds = [friend.userId, ...requested];

  const discoveryQuery = useQuery({
    queryKey: across
      ? queryKeys.games.discoveryAcross(userIds)
      : queryKeys.games.discovery(friend.userId),
    queryFn: () =>
      fetchGameDiscovery(token, across ? { userIds } : { friendUserId: friend.userId }),
    enabled: !!friend.userId,
  });
  const games = discoveryQuery.data?.games ?? [];
  // The feed omits games the viewer already has, so an empty list means either
  // "they have no games" or "you have them all". Only the single-friend form
  // reports `friendGameCount`, which tells the two apart.
  const friendGameCount = discoveryQuery.data?.friendGameCount;
  // Worded from the rows on screen, not from who was asked about: the new
  // friend's games can all be ones the viewer already has.
  const copy = postAcceptGamesCopy({ friend, games });

  const markAdded = (id: string) => setAdded((ids) => (ids.includes(id) ? ids : [...ids, id]));
  // Refresh only the home's My Games — this step's own list stays put so an
  // added row keeps its place and reads "Added".
  const refreshMine = () =>
    void queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(localDateKey()) });
  const failed = (e: unknown) =>
    showToast({ message: errorMessage(e, "Couldn't add the game"), tone: "danger" });

  const addOne = useMutation({
    mutationFn: (game: DiscoveryGame) => addGame(game.game.url, token),
    onMutate: (game) => setAdding((ids) => [...ids, game.game.id]),
    onSuccess: (_data, game) => {
      haptics.medium();
      markAdded(game.game.id);
      refreshMine();
    },
    onError: failed,
    onSettled: (_data, _e, game) => setAdding((ids) => ids.filter((id) => id !== game.game.id)),
  });

  // One request at a time; each row settles as its own add lands, so a failure
  // partway keeps what already went through.
  const addAll = useMutation({
    mutationFn: async () => {
      const toAdd = games.filter((g) => !added.includes(g.game.id));
      setAdding(toAdd.map((g) => g.game.id));
      for (const g of toAdd) {
        await addGame(g.game.url, token);
        markAdded(g.game.id);
        setAdding((ids) => ids.filter((id) => id !== g.game.id));
      }
    },
    onSuccess: () => haptics.medium(),
    onError: failed,
    onSettled: () => {
      setAdding([]);
      refreshMine();
    },
  });

  const remaining = games.filter((g) => !added.includes(g.game.id)).length;
  const busy = addAll.isPending;

  if (discoveryQuery.isLoading) {
    return (
      <StepScreen friend={friend} testID="friend-accept-picker">
        <ActivityIndicator color={tokens.accent.default} style={styles.loading} />
      </StepScreen>
    );
  }

  if (discoveryQuery.isError) {
    return (
      <StepScreen
        friend={friend}
        caption="Couldn't load their games."
        testID="friend-accept-picker"
        footer={
          <>
            <Button
              label="Try again"
              onPress={() => void discoveryQuery.refetch()}
              loading={discoveryQuery.isRefetching}
              testID="friend-accept-picker-retry"
            />
            <Button
              label="Skip"
              variant="ghost"
              onPress={onDone}
              testID="friend-accept-picker-done"
            />
          </>
        }
      />
    );
  }

  if (games.length === 0) {
    return (
      <StepScreen
        friend={friend}
        caption={
          across
            ? null
            : friendGameCount === 0
              ? `${name} hasn't added any games yet.`
              : `You already have all of ${name}'s games.`
        }
        testID="friend-accept-picker"
        footer={<Button label="Go to Games" onPress={onDone} testID="friend-accept-picker-done" />}
      />
    );
  }

  return (
    <StepScreen
      friend={friend}
      caption={copy.caption}
      testID="friend-accept-picker"
      footer={
        remaining === 0 ? (
          <Button label="Done" onPress={onDone} testID="friend-accept-picker-done" />
        ) : (
          <>
            <Button
              label={remaining === games.length ? "Add all" : `Add the other ${remaining}`}
              onPress={() => addAll.mutate()}
              loading={busy}
              disabled={busy}
              testID="friend-accept-add-all"
            />
            <Button
              label={added.length > 0 ? "Done" : "Skip"}
              variant="ghost"
              onPress={onDone}
              disabled={busy}
              testID="friend-accept-picker-done"
            />
          </>
        )
      }
    >
      <FriendGameSuggestions
        games={games}
        addingGameIds={adding}
        addedGameIds={added}
        onAdd={(g) => addOne.mutate(g)}
        hideFriendLine={copy.singlePlayer}
        testIDPrefix="friend-accept-suggestion"
      />
    </StepScreen>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: tokens.space.xl },
  pressed: { opacity: 0.6 },
  personRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 60,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  personIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
  },
  personText: { flex: 1, minWidth: 0 },
  requested: { paddingHorizontal: tokens.space.sm },
});
