import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { acceptFriendRequest, fetchFriendRequestPreview } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { removeItem, setItem } from "@workshop/api-client/storage";
import { haptics } from "@workshop/ui";
import { type Href, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Avatar, Button, Card, Text, tokens } from "../../theme";
import { OpenInAppCard } from "../components/OpenInAppCard";
import { useInAppBrowserPrompt } from "../hooks/useInAppBrowserPrompt";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { OTHER_LINK_STASH_KEYS, PENDING_FRIEND_INVITE_TOKEN_KEY } from "../lib/inviteStash";
import { useGamesRuntime } from "../runtime";
import { LinkMessage } from "./challengeLink/parts";
import { Centered, PostAcceptPicker, styles } from "./friendAccept/PostAcceptPicker";

/**
 * Deep-link landing for a friend invite (`/friends/accept/:token`, minted by
 * `POST /v1/friends/invite`). Mirrors the list invite round-trip
 * (`onboarding/accept-invite.tsx` + `inviteStash`) so a brand-new user can
 * sign in mid-flow and land back here.
 *
 * Preview the inviter before sign-in, then explicitly add them or send a request.
 * Only an accepted response enters the people/game picker; pending offers games
 * while the recipient waits. The server owns whether the friendship formed.
 *
 * Unlike the list invite — which auto-accepts on mount — a friend invite
 * previews the inviter and waits for an explicit **Accept** (spec §3.4): you
 * see who's adding you before the edge forms.
 *
 * Flow:
 *   1. Stash the token so a sign-in round-trip recovers it.
 *   2. Signed-out → show the preview; its sign-in button leaves the stash so
 *      AuthGate returns here once signed in.
 *   3. Signed-in → preview the inviter, then on Accept POST the acceptance,
 *      clear the stash, refresh the friend + games caches, and show the
 *      post-accept picker of the new friend's games (G3) — so a brand-new user
 *      leaves onboarding with a populated home.
 */
export default function AcceptFriendInvite() {
  const params = useLocalSearchParams<{ token?: string }>();
  const inviteToken = Array.isArray(params.token) ? params.token[0] : params.token;
  const { status, token: authToken, user, routes, appName, appScheme } = useGamesRuntime();
  const { showAppPrompt, continueOnWeb } = useInAppBrowserPrompt(
    inviteToken ? `/friends/accept/${encodeURIComponent(inviteToken)}` : null,
  );
  const router = useRouter();
  const openProfile = useOpenProfile();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [requestSent, setRequestSent] = useState(false);
  const [acceptedFriend, setAcceptedFriend] = useState<{
    userId: string;
    displayName: string | null;
  } | null>(null);

  // Stash on mount so a redirect through /sign-in can recover the token. Gated
  // on the flag so a stale link can never strand a prod (flag-off) user.
  useEffect(() => {
    if (!inviteToken) return;
    setItem(PENDING_FRIEND_INVITE_TOKEN_KEY, inviteToken).catch(() => {});
    // The link opened last wins over a challenge link opened before it.
    for (const key of OTHER_LINK_STASH_KEYS.oldLink) removeItem(key).catch(() => {});
  }, [inviteToken]);

  // Leaving an account clears every link stash (a refused refresh included),
  // so a link still on screen when that happens stashes itself again and
  // sign-in comes back to it. Only the screen in front: one left lower in the
  // stack must not bring an old link back after a plain sign-out.
  const focused = useIsFocused();
  useEffect(() => {
    if (inviteToken && focused && status === "signed-out")
      setItem(PENDING_FRIEND_INVITE_TOKEN_KEY, inviteToken).catch(() => {});
  }, [inviteToken, focused, status]);

  // Always with the session (an expired one is a 401 that `apiRequest`
  // refreshes), so `viewerIsFriend` is about this viewer. The stash is only
  // dropped once the invite is acted on, never on this read.
  const previewQuery = useQuery({
    queryKey: [...queryKeys.friends.requestPreview(inviteToken ?? ""), status],
    queryFn: () => fetchFriendRequestPreview(inviteToken ?? "", authToken),
    enabled:
      !!inviteToken &&
      (status === "signed-out" || (status === "signed-in" && !!authToken)) &&
      !acceptedFriend &&
      !showAppPrompt,
  });

  const acceptMutation = useMutation({
    mutationFn: () => acceptFriendRequest(inviteToken ?? "", authToken),
    onSuccess: (data) => {
      haptics.medium();
      // Pending is not a friendship: never expose friends or promise shared scores yet.
      if (data.status === "pending") setRequestSent(true);
      else setAcceptedFriend(data.friend);
      void removeItem(PENDING_FRIEND_INVITE_TOKEN_KEY).catch(() => {});
      void queryClient.invalidateQueries({ queryKey: queryKeys.friends.all });
      void queryClient.invalidateQueries({ queryKey: ["games"] });
    },
    onError: (e) => {
      setError(errorMessage(e, "Couldn't accept the invite"));
    },
  });

  if (showAppPrompt) {
    return (
      <Centered testID="friend-accept-open-in-app">
        <OpenInAppCard
          appName={appName}
          url={`${appScheme}:///friends/accept/${encodeURIComponent(inviteToken ?? "")}`}
          onContinue={continueOnWeb}
        />
      </Centered>
    );
  }

  if (!inviteToken) {
    return (
      <Centered>
        <Card style={styles.card} elevated>
          <Text variant="title">Invite link missing token</Text>
          <Text tone="secondary">Ask your friend to send you a fresh invite link.</Text>
          <Button
            label="Go home"
            onPress={() => router.replace(routes.root as Href)}
            testID="friend-accept-home"
          />
        </Card>
      </Centered>
    );
  }

  if (error) {
    return (
      <Centered>
        <Card style={styles.card} elevated>
          <Text variant="title">Couldn't add friend</Text>
          <Text tone="secondary" testID="friend-accept-error">
            {error}
          </Text>
          <Button label="Try again" onPress={() => setError(null)} testID="friend-accept-retry" />
          <Button
            label="Go home"
            onPress={() => router.replace(routes.root as Href)}
            testID="friend-accept-home"
          />
        </Card>
      </Centered>
    );
  }

  // Still resolving auth or waiting for the display-name step.
  if (status !== "signed-in" && status !== "signed-out") {
    return (
      <Centered testID="friend-accept-loading">
        <ActivityIndicator color={tokens.accent.default} />
        <Text tone="secondary" style={styles.loadingText}>
          Sign in to add your friend
        </Text>
      </Centered>
    );
  }

  // Accepted — pick which of the new friend's games to add (skippable).
  if (acceptedFriend) {
    return (
      <PostAcceptPicker
        friend={acceptedFriend}
        token={authToken}
        onDone={() => router.replace(routes.home as Href)}
      />
    );
  }

  if (previewQuery.isPending) {
    return (
      <Centered testID="friend-accept-loading">
        <ActivityIndicator color={tokens.accent.default} />
      </Centered>
    );
  }

  if (previewQuery.isError) {
    const dead = previewQuery.error instanceof ApiError && previewQuery.error.status === 404;
    return (
      <Centered>
        <Card style={styles.card} elevated>
          <Text variant="title">{dead ? "Invite not found" : "Couldn't load the invitation"}</Text>
          <Text tone="secondary">
            {dead
              ? "This invite link isn't valid anymore."
              : "Check your connection and try again."}
          </Text>
          {!dead ? <Button label="Try again" onPress={() => void previewQuery.refetch()} /> : null}
          <Button
            label="Go home"
            onPress={() => {
              void removeItem(PENDING_FRIEND_INVITE_TOKEN_KEY).catch(() => {});
              router.replace(routes.root as Href);
            }}
            testID="friend-accept-home"
          />
        </Card>
      </Centered>
    );
  }

  const preview = previewQuery.data;
  const inviterName = preview.inviter.displayName?.trim() || "Someone";
  const isOwnInvite = preview.inviter.userId === user?.id;
  // The server says whether Add forms the friendship at once (seven days,
  // ten instant joins); absent = an ordinary request.
  const instant = preview.instant ?? false;

  if (requestSent) {
    return (
      <LinkMessage
        title={`Request sent to ${inviterName}`}
        body={`Once ${inviterName} accepts, you can compare scores and find people you both know. Pick a game while you wait.`}
        actionLabel="Find a game"
        onAction={() => router.replace("/games/add" as Href)}
        secondary={{ label: "Go home", onPress: () => router.replace(routes.home as Href) }}
        testID="friend-invite-requested"
      />
    );
  }

  // Already friends — nothing to accept; the link just opens their profile.
  if (preview.viewerIsFriend && !isOwnInvite) {
    return <RedirectToProfile userId={preview.inviter.userId} />;
  }

  // You opened your own link — nothing to accept; point you back to Friends.
  if (isOwnInvite) {
    return (
      <Centered>
        <Card style={styles.card} elevated>
          <Text variant="title">This is your invite link</Text>
          <Text tone="secondary">Send it to a friend so they can add you.</Text>
          <Button
            label="Back to Friends"
            onPress={() => router.replace(routes.friends as Href)}
            testID="friend-accept-home"
          />
        </Card>
      </Centered>
    );
  }

  return (
    <Centered testID="friend-accept">
      <Card style={styles.card} elevated>
        <View style={styles.inviterBlock}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View ${inviterName}'s profile`}
            onPress={() => openProfile(preview.inviter.userId, inviteToken)}
            disabled={status !== "signed-in"}
            style={({ pressed }) => [styles.identity, pressed && styles.identityPressed]}
            testID="friend-accept-inviter"
          >
            <Avatar
              name={preview.inviter.displayName}
              imageUrl={userAvatarImageUrl(preview.inviter.userId)}
              size="lg"
              testID="friend-accept-avatar"
            />
            <Text variant="title" style={styles.inviterTitle}>
              {inviterName} invited you to HighScore
            </Text>
          </Pressable>
          <Text tone="secondary" style={styles.inviterCaption}>
            {!instant
              ? `Send ${inviterName} a friend request, then find games to play. Once they accept, you’ll see each other’s scores.`
              : "Accept to start comparing daily scores. You'll see each other on shared games."}
          </Text>
        </View>
        <Button
          label={
            status === "signed-out"
              ? "Sign up or sign in"
              : !instant
                ? "Send friend request"
                : `Add ${inviterName}`
          }
          onPress={() =>
            status === "signed-out"
              ? router.replace(routes.signIn as Href)
              : acceptMutation.mutate()
          }
          loading={acceptMutation.isPending}
          disabled={acceptMutation.isPending}
          testID="friend-accept-button"
        />
        <Button
          label="Not now"
          variant="ghost"
          onPress={() => {
            removeItem(PENDING_FRIEND_INVITE_TOKEN_KEY).catch(() => {});
            router.replace(routes.root as Href);
          }}
          disabled={acceptMutation.isPending}
          testID="friend-accept-decline"
        />
      </Card>
    </Centered>
  );
}

/**
 * Render-time redirect for an invite the viewer has already accepted: drop the
 * stash (so sign-in can't bounce back here) and replace the route with the
 * inviter's profile. A component rather than an inline effect so the hooks
 * above the early return stay unconditional.
 */
function RedirectToProfile({ userId, via }: { userId: string; via?: string }) {
  const router = useRouter();
  const { routes } = useGamesRuntime();
  useEffect(() => {
    removeItem(PENDING_FRIEND_INVITE_TOKEN_KEY).catch(() => {});
    router.replace(routes.friendProfile(userId, via) as Href);
  }, [router, routes, userId, via]);
  return (
    <Centered testID="friend-accept-loading">
      <ActivityIndicator color={tokens.accent.default} />
    </Centered>
  );
}
