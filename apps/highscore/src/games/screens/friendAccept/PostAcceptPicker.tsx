// Shared tail of both link flows — friend invite (`/friends/accept/:token`)
// and play link (`/g/:token`). Once the friendship exists:
//   1. The new friend's friends the viewer isn't connected to yet
//      (`GET /v1/friends/mutuals`, filtered to those this friend vouches
//      for). Add = a directed request. Skipped when there are none.
//   2. Games — which ones the two already share, then what could be added,
//      grouped by who plays it (`GET /v1/games/discovery?users=…&includeOwned=1`
//      across the new friend plus everyone just requested; `postAcceptGames`).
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
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, Text, tokens, useToast } from "../../../theme";
import { addGame, fetchGameDiscovery } from "../../api/games";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import { localDateKey } from "../../lib/gameDate";
import { alsoFriendsWithLine, mutualsVia } from "../../lib/mutualsVia";
import { postAcceptGames } from "../../lib/postAcceptGames";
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
  // People requested in this session — their games are offered below. A
  // request can come back already accepted (they had asked first).
  const [requested, setRequested] = useState<{ userId: string; pending: boolean }[]>([]);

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
        onRequested={(userId, pending) =>
          setRequested((all) =>
            all.some((r) => r.userId === userId) ? all : [...all, { userId, pending }],
          )
        }
        onContinue={() => setStep("games")}
      />
    );
  }
  return <GamesStep friend={friend} token={token} requested={requested} onDone={onDone} />;
}

/**
 * Step 1 — the new friend's friends. Each Add sends a directed request (they
 * still have to accept); the row then reads "Requested", or "Friends" when
 * they had already asked.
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
  requested: { userId: string; pending: boolean }[];
  onRequested: (userId: string, pending: boolean) => void;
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
    onSuccess: (data, userId) => {
      haptics.medium();
      onRequested(userId, data.status !== "accepted");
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
          const sent = requested.find((r) => r.userId === person.userId);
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
              {sent ? (
                <Text
                  variant="label"
                  tone="muted"
                  style={styles.requested}
                  testID={`friend-accept-requested-${person.userId}`}
                >
                  {sent.pending ? "Requested" : "Friends"}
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
 * Step 2 — the games the two already share, then the ones to add, grouped by
 * who plays them. Always skippable; every exit lands on the Games home.
 */
function GamesStep({
  friend,
  token,
  requested,
  onDone,
}: {
  friend: Friend;
  token: string | null;
  requested: { userId: string; pending: boolean }[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [adding, setAdding] = useState<string[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const userIds = [friend.userId, ...requested.map((r) => r.userId)];

  // Owned games included: the ones both play are the point of the friendship,
  // and without them "you have all their games" is indistinguishable from
  // "they have none".
  const discoveryQuery = useQuery({
    queryKey: [...queryKeys.games.discoveryAcross(userIds), "owned"],
    queryFn: () => fetchGameDiscovery(token, { userIds, includeOwned: true }),
  });
  const { caption, sections, addable } = postAcceptGames({
    friend,
    games: discoveryQuery.data?.games ?? [],
    pendingIds: requested.filter((r) => r.pending).map((r) => r.userId),
  });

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
      const toAdd = addable.filter((g) => !added.includes(g.game.id));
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

  const remaining = addable.filter((g) => !added.includes(g.game.id)).length;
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

  return (
    <StepScreen
      friend={friend}
      caption={caption}
      testID="friend-accept-picker"
      footer={
        addable.length === 0 ? (
          <Button label="Go to Games" onPress={onDone} testID="friend-accept-picker-done" />
        ) : remaining === 0 ? (
          <Button label="Done" onPress={onDone} testID="friend-accept-picker-done" />
        ) : (
          <>
            <Button
              label={
                addable.length === 1
                  ? "Add"
                  : remaining === addable.length
                    ? `Add all ${remaining}`
                    : `Add the other ${remaining}`
              }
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
      {sections.map((section) => (
        <View key={section.key} testID={`friend-accept-section-${section.key}`}>
          <Text variant="heading" accessibilityRole="header" {...SECTION_HEADING_LEVEL}>
            {section.label}
          </Text>
          {section.note ? (
            <Text variant="caption" tone="muted">
              {section.note}
            </Text>
          ) : null}
          <FriendGameSuggestions
            games={section.games}
            addingGameIds={adding}
            addedGameIds={added}
            onAdd={(g) => addOne.mutate(g)}
            hideFriendLine={!section.showPlayers}
            testIDPrefix="friend-accept-suggestion"
          />
        </View>
      ))}
    </StepScreen>
  );
}

// react-native-web renders a bare header role as an <h1>; these sit under the
// page title.
const SECTION_HEADING_LEVEL = Platform.OS === "web" ? { "aria-level": 2 } : {};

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
