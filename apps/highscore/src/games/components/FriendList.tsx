import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { fetchFriendRequests, fetchFriends, sendFriendRequest } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { FriendRequestsResponse, FriendsResponse, FriendUser } from "@workshop/shared/friends";
import { haptics } from "@workshop/ui";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { View } from "react-native";
import { Text, useToast } from "../../theme";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { useGamesRuntime } from "../runtime";
import { FriendAction, FriendRow } from "./FriendRow";

/** All social lists share request state, cache updates and error feedback. */
export function FriendList<T extends FriendUser>({
  people,
  subtitle,
  allowRequests = true,
  onRequested,
  testID = "friend-list",
}: {
  people: T[];
  subtitle?: (person: T) => string | undefined;
  allowRequests?: boolean;
  onRequested?: (userId: string) => void;
  testID?: string;
}) {
  const rows = useFriendRows<T>({ allowRequests, onRequested });
  return (
    <View testID={testID}>
      {rows.retryNotice}
      {people.map((person) =>
        rows.renderRow(person, { subtitle: subtitle?.(person), testIDPrefix: testID }),
      )}
    </View>
  );
}

/**
 * The request state behind `FriendList`, for a screen that renders its rows
 * itself (the Friends screen's virtualized list). `renderRow` draws one
 * `FriendRow` with its Add / Requested / Accept action; `retryNotice` is the
 * "Couldn't load friend requests" line to show above the rows, or null.
 * `loadImage: false` draws initials until the row has been on screen.
 */
export function useFriendRows<T extends FriendUser>({
  allowRequests = true,
  onRequested,
}: {
  allowRequests?: boolean;
  onRequested?: (userId: string) => void;
} = {}) {
  const { token, user } = useGamesRuntime();
  const router = useRouter();
  const openProfile = useOpenProfile();
  const client = useQueryClient();
  const { showToast } = useToast();
  const livePoll = useLivePollingInterval();
  const inFlight = useRef(new Set<string>());
  const [sending, setSending] = useState<string[]>([]);
  const friends = useQuery({
    queryKey: queryKeys.friends.all,
    queryFn: () => fetchFriends(token),
    enabled: !!token && allowRequests,
    refetchInterval: allowRequests ? livePoll : false,
  });
  const requests = useQuery({
    queryKey: queryKeys.friends.requests,
    queryFn: () => fetchFriendRequests(token),
    enabled: !!token && allowRequests,
    refetchInterval: allowRequests ? livePoll : false,
  });
  const ready = !!friends.data && !!requests.data;
  const failed = friends.isError || requests.isError;
  const friendIds = new Set(friends.data?.friends.map((friend) => friend.userId));
  const outboundIds = new Set(requests.data?.outbound.map((person) => person.userId));
  const inboundIds = new Set(requests.data?.inbound.map((person) => person.userId));

  const send = useMutation({
    mutationFn: (person: T) => sendFriendRequest(person.userId, token),
    onSuccess: async (result, person) => {
      haptics.medium();
      // Publish the server's result before refetching, so every mounted list
      // agrees immediately. An inbound cross-request becomes a friendship.
      client.setQueryData<FriendRequestsResponse>(
        queryKeys.friends.requests,
        (old) =>
          old && {
            inbound: old.inbound.filter((p) => p.userId !== person.userId),
            outbound: [
              ...old.outbound.filter((p) => p.userId !== person.userId),
              ...(result.status === "pending"
                ? [{ ...person, requestedAt: new Date().toISOString() }]
                : []),
            ],
          },
      );
      const accepted = result.friend;
      if (result.status === "accepted" && accepted) {
        client.setQueryData<FriendsResponse>(
          queryKeys.friends.all,
          (old) =>
            old && {
              friends: [...old.friends.filter((p) => p.userId !== accepted.userId), accepted],
            },
        );
      }
      onRequested?.(person.userId);
      // Keep discovery rows in place while someone works through them.
      // Refresh their source on the next visit, all other social views now.
      await client.invalidateQueries({ queryKey: queryKeys.friends.mutuals, refetchType: "none" });
      await client.invalidateQueries({
        queryKey: queryKeys.friends.all,
        predicate: (query) => query.queryKey[1] !== "mutuals",
      });
      if (result.status === "accepted") await client.invalidateQueries({ queryKey: ["games"] });
    },
    onError: (error) =>
      showToast({ message: errorMessage(error, "Couldn't send that request."), tone: "danger" }),
    onSettled: (_data, _error, person) => {
      inFlight.current.delete(person.userId);
      setSending((ids) => ids.filter((id) => id !== person.userId));
    },
  });

  const retryNotice =
    allowRequests && failed && !ready ? (
      <View>
        <Text tone="secondary">Couldn't load friend requests.</Text>
        <FriendAction
          label="Retry"
          onPress={() => {
            void friends.refetch();
            void requests.refetch();
          }}
        />
      </View>
    ) : null;

  const renderRow = (
    person: T,
    {
      subtitle,
      testIDPrefix,
      loadImage,
    }: { subtitle?: string; testIDPrefix: string; loadImage?: boolean },
  ) => {
    const self = person.userId === user?.id;
    const connected = !allowRequests || friendIds.has(person.userId);
    const requested = outboundIds.has(person.userId);
    const inbound = inboundIds.has(person.userId);
    const label = requested ? "Requested" : inbound ? "Accept" : "Add";
    return (
      <FriendRow
        key={person.userId}
        person={person}
        subtitle={self ? "You" : subtitle}
        loadImage={loadImage}
        onPress={() => (self ? router.push("/profile") : openProfile(person.userId))}
        testID={`${testIDPrefix}-${person.userId}`}
        action={
          !self && !connected ? (
            <FriendAction
              label={label}
              accessibilityLabel={`${label} ${person.displayName?.trim() || "Someone"}`}
              disabled={requested || !ready}
              busy={sending.includes(person.userId) || (!ready && !failed)}
              testID={`${testIDPrefix}-add-${person.userId}`}
              onPress={() => {
                if (inFlight.current.has(person.userId)) return;
                inFlight.current.add(person.userId);
                setSending((ids) => [...ids, person.userId]);
                send.mutate(person);
              }}
            />
          ) : undefined
        }
      />
    );
  };

  return { renderRow, retryNotice, friendsQuery: friends, requestsQuery: requests };
}
