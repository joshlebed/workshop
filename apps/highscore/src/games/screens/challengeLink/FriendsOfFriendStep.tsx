// The step after a challenge link made a friendship: that friend's friends,
// each with Add (a directed friend request; the row flips to "Requested",
// or drops the action when an inbound request is accepted). Skip / Continue pinned at the
// bottom. Skipped entirely — `onDone` at once — when there is nobody to list or
// the list fails to load. Lifted from PR #648's people step; no games step
// follows it (docs/highscore-pokes-v2.md → "The new-account flow").

import { useQuery } from "@tanstack/react-query";
import { fetchMutuals } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator } from "react-native";
import { Button, tokens } from "../../../theme";
import { FriendList } from "../../components/FriendList";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import { alsoFriendsWithLine, friendsStepCopy, friendsStepState } from "../../lib/challengeLanding";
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
  const openProfile = useOpenProfile();
  const [requested, setRequested] = useState(false);
  const copy = friendsStepCopy(friend.displayName);

  // The friendship just formed, so a read from now on holds this friend's
  // circle (plus older friends' circles, which `mutualsVia` filters out). A
  // cached list from before it cannot decide anything (`friendsStepState`):
  // read again on mount and wait for that answer.
  const [since] = useState(Date.now);
  const mutualsQuery = useQuery({
    queryKey: queryKeys.friends.mutuals,
    queryFn: () => fetchMutuals(token),
    staleTime: 0,
    refetchOnMount: "always",
    // The list on screen stays put while the viewer works through it.
    refetchOnWindowFocus: false,
    retry: false,
  });
  const people = mutualsQuery.data ? mutualsVia(mutualsQuery.data.mutuals, friend.userId) : null;
  const state = friendsStepState({
    people,
    dataUpdatedAt: mutualsQuery.dataUpdatedAt,
    isError: mutualsQuery.isError,
    errorUpdatedAt: mutualsQuery.errorUpdatedAt,
    since,
  });

  // Nobody to list, or the list failed: this step does not appear.
  const skippedRef = useRef(false);
  useEffect(() => {
    if (state !== "skip" || skippedRef.current) return;
    skippedRef.current = true;
    onDone();
  }, [state, onDone]);

  if (state !== "show" || !people) {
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
          label={requested ? "Continue" : "Skip"}
          variant={requested ? "primary" : "secondary"}
          onPress={onDone}
          testID="challenge-friends-continue"
        />
      }
    >
      <PersonHead
        person={friend}
        title={copy.title}
        line={copy.line}
        onPress={() => openProfile(friend.userId)}
        testID="challenge-friends-head"
      />
      <FriendList
        people={people}
        subtitle={(person) => alsoFriendsWithLine(person, friend.userId) || undefined}
        onRequested={() => setRequested(true)}
        testID="challenge-friends-person"
      />
    </PinnedPage>
  );
}
