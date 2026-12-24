// The Profile page (/profile), reached from the home header's avatar.
//
// Hierarchy, top to bottom, by what the player comes here to do:
//   1. Who you are: picture and name, one line, with a quiet "Edit profile"
//      that opens the editor in place (the editor is not on the page until asked).
//   2. Friend requests: the only thing here that waits on you, so it sits
//      first under your name, Accept and Decline on each; gone when empty.
//   3. Friends: the count, the one way into the friends list.
//   then the settings lists, regrouped (Admin, Account, Help, Legal), sign
//   out, account deletion, and the running build as a quiet last line. The rows and sections with rules of
//   their own (admin, blocked users, deletion) live in `ProfileRows.tsx`.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import {
  acceptFriendRequestFrom,
  fetchFriendRequests,
  fetchFriends,
  removeFriendRequest,
} from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { FriendRequestSummary } from "@workshop/shared/friends";
import { haptics } from "@workshop/ui";
import { goBack } from "@workshop/ui/navigation";
import { type Href, useRouter } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, TextInput, type TextStyle, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { fetchMyFeedback, myFeedbackQueryKey } from "../api/feedback";
import { useOpenFeedback } from "../feedback/FeedbackProvider";
import { feedbackRowAction, feedbackThreadHref, youFeedbackSummary } from "../feedback/threads";
import { FriendAction, FriendRow } from "../games/components/FriendRow";
import { useOpenProfile } from "../games/hooks/useOpenProfile";
import { friendCountLabel } from "../games/lib/inbox";
import { useAuth } from "../hooks/useAuth";
import { SHARE_SETUP_SUPPORTED } from "../hooks/useShareAnnouncement";
import { pickProfilePhoto } from "../lib/profilePhoto";
import { PRIVACY_ROUTE, SUPPORT_ROUTE, TERMS_ROUTE } from "../lib/publicRoutes";
import {
  Avatar,
  Button,
  bodyType,
  Columns,
  glow,
  IconButton,
  PixelIcon,
  Screen,
  sectionLabelType,
  Text,
  tokens,
  useScreenLayout,
  useToast,
} from "../theme";
import {
  AdminGroup,
  BlockedUsersRow,
  BuildFooter,
  DeleteAccountSection,
  Group,
  InfoRow,
  LinkRow,
  TextAction,
} from "./ProfileRows";

export default function YouPage() {
  const { wide } = useScreenLayout();
  const { token, user, signOut } = useAuth();
  const router = useRouter();
  const openFeedback = useOpenFeedback();
  const livePoll = useLivePollingInterval();
  const [editing, setEditing] = useState(false);

  const friendsQuery = useQuery({
    queryKey: queryKeys.friends.all,
    queryFn: () => fetchFriends(token),
    enabled: !!token,
  });
  const friendCount = friendsQuery.data?.friends.length;

  return (
    <Screen wide={wide} style={styles.root} testID="you-screen">
      <View style={styles.headerNav}>
        <IconButton
          accessibilityLabel="Back"
          onPress={() => goBack("/")}
          testID="profile-edit-close"
        >
          <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
        </IconButton>
        <Text variant="title">Profile</Text>
        <View style={styles.navSpacer} />
      </View>

      <KeyboardAwareScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        bottomOffset={tokens.space.lg}
      >
        <Columns
          wide={wide}
          gap={tokens.space.xl}
          first={
            <>
              {editing ? (
                <ProfileEditor onDone={() => setEditing(false)} />
              ) : (
                <View style={styles.identity} testID="you-identity">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Edit profile"
                    onPress={() => setEditing(true)}
                    testID="you-avatar"
                  >
                    <Avatar
                      name={user?.displayName ?? user?.email ?? null}
                      imageUrl={user?.avatarUrl ?? null}
                      size="xl"
                    />
                  </Pressable>
                  <View style={styles.identityText}>
                    <Text variant="title" numberOfLines={2} testID="you-name">
                      {user?.displayName?.trim() || "You"}
                    </Text>
                    <TextAction
                      label="Edit profile"
                      onPress={() => setEditing(true)}
                      testID="you-edit-profile"
                    />
                  </View>
                </View>
              )}
              <FriendRequests token={token} livePoll={livePoll} />
              <Group title="Friends">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    friendCount === undefined
                      ? "Friends"
                      : `Friends, ${friendCountLabel(friendCount)}`
                  }
                  onPress={() => router.push("/friends")}
                  testID="you-friends"
                  style={({ pressed, hovered }) => [
                    styles.row,
                    (pressed || hovered) && styles.rowHover,
                  ]}
                >
                  <PixelIcon name="users" size={24} color={tokens.text.secondary} />
                  <Text style={styles.rowText} numberOfLines={1} testID="you-friends-count">
                    {friendCount === undefined ? "Friends" : friendCountLabel(friendCount)}
                  </Text>
                  <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
                </Pressable>
              </Group>
              <AdminGroup />
            </>
          }
        >
          <Group title="Account">
            {user?.email ? (
              <InfoRow label="Email" value={user.email} testID="profile-email" />
            ) : null}
            <LinkRow
              label="Notifications"
              onPress={() => router.push("/settings/notifications")}
              testID="open-notification-settings"
            />
            {SHARE_SETUP_SUPPORTED ? (
              <LinkRow
                label="Share sheet"
                onPress={() => router.push("/share-setup" as Href)}
                testID="profile-share-setup"
              />
            ) : null}
            <BlockedUsersRow />
          </Group>
          <Group title="Help">
            <FeedbackRow token={token} onCompose={() => openFeedback()} />
            <LinkRow
              label="Support"
              onPress={() => router.push(SUPPORT_ROUTE)}
              testID="open-support"
            />
          </Group>
          <Group title="Legal">
            <LinkRow
              label="Privacy policy"
              onPress={() => router.push(PRIVACY_ROUTE)}
              testID="open-privacy"
            />
            <LinkRow
              label="Terms of use"
              onPress={() => router.push(TERMS_ROUTE)}
              testID="open-terms"
            />
          </Group>
          <View style={styles.signOutRow}>
            <Button
              label="Sign out"
              variant="ghost"
              size="md"
              onPress={() => void signOut()}
              testID="sign-out"
            />
          </View>
          <DeleteAccountSection />
        </Columns>
        <BuildFooter />
      </KeyboardAwareScrollView>
    </Screen>
  );
}

/**
 * Help → Feedback: with nothing sent yet (and nothing from HighScore) it opens
 * the Feedback sheet; otherwise it opens `/feedback`, the threads with the
 * team, which has its own button to send more. The line under it says how much
 * was sent and whether HighScore answered.
 */
function FeedbackRow({ token, onCompose }: { token: string | null; onCompose: () => void }) {
  const router = useRouter();
  const query = useQuery({
    queryKey: myFeedbackQueryKey,
    queryFn: () => fetchMyFeedback(token),
    enabled: !!token,
  });
  const threads = query.data?.threads;
  const action = feedbackRowAction(threads);
  return (
    <LinkRow
      label="Feedback"
      {...(threads && threads.length > 0 ? { detail: youFeedbackSummary(threads) } : {})}
      onPress={() => (action === "compose" ? onCompose() : router.push(feedbackThreadHref()))}
      testID="send-feedback"
    />
  );
}

/**
 * Pending inbound friend requests, each with Accept and Decline: the same
 * calls and toasts as the old Friends screen. Nothing at all when there are
 * none. A row's name opens that person's profile.
 */
function FriendRequests({ token, livePoll }: { token: string | null; livePoll: number | false }) {
  const openProfile = useOpenProfile();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [answeringIds, setAnsweringIds] = useState<string[]>([]);

  const requestsQuery = useQuery({
    queryKey: queryKeys.friends.requests,
    queryFn: () => fetchFriendRequests(token),
    enabled: !!token,
    refetchInterval: livePoll,
  });
  const inbound = requestsQuery.data?.inbound ?? [];

  const acceptMutation = useMutation({
    mutationFn: (userId: string) => {
      setAnsweringIds((ids) => [...ids, userId]);
      return acceptFriendRequestFrom(userId, token);
    },
    onSuccess: async (data) => {
      haptics.medium();
      showToast({
        message: `You're now friends with ${data.friend.displayName?.trim() || "them"}!`,
        tone: "success",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.friends.all }),
        queryClient.invalidateQueries({ queryKey: ["games"] }),
      ]);
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't accept that request."), tone: "danger" });
    },
    onSettled: (_data, _err, userId) => {
      setAnsweringIds((ids) => ids.filter((id) => id !== userId));
    },
  });

  const declineMutation = useMutation({
    mutationFn: (userId: string) => {
      setAnsweringIds((ids) => [...ids, userId]);
      return removeFriendRequest(userId, token);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.friends.all });
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't decline that request."), tone: "danger" });
    },
    onSettled: (_data, _err, userId) => {
      setAnsweringIds((ids) => ids.filter((id) => id !== userId));
    },
  });

  if (inbound.length === 0) return null;
  return (
    <View style={styles.group} testID="you-friend-requests">
      <Text style={[styles.sectionLabel, styles.requestsLabel]}>
        {inbound.length === 1 ? "1 friend request" : `${inbound.length} friend requests`}
      </Text>
      <View>
        {inbound.map((request) => (
          <RequestRow
            key={request.userId}
            request={request}
            answering={answeringIds.includes(request.userId)}
            onOpen={() => openProfile(request.userId)}
            onAccept={() => acceptMutation.mutate(request.userId)}
            onDecline={() => declineMutation.mutate(request.userId)}
          />
        ))}
      </View>
    </View>
  );
}

function RequestRow({
  request,
  answering,
  onOpen,
  onAccept,
  onDecline,
}: {
  request: FriendRequestSummary;
  answering: boolean;
  onOpen: () => void;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const name = request.displayName?.trim() || "Someone";
  return (
    <FriendRow
      person={request}
      subtitle="Wants to be friends"
      onPress={onOpen}
      testID={`you-request-${request.userId}`}
      action={
        <>
          <FriendAction
            label="Accept"
            busy={answering}
            accessibilityLabel={`Accept ${name}`}
            onPress={onAccept}
            testID={`you-request-accept-${request.userId}`}
          />
          <FriendAction
            label="Decline"
            quiet
            disabled={answering}
            accessibilityLabel={`Decline ${name}`}
            onPress={onDecline}
            testID={`you-request-decline-${request.userId}`}
          />
        </>
      }
    />
  );
}

/**
 * Picture and name, editable as on the old page (same validation, same
 * `updateProfile` patch of only what changed, same toast). Opened in place
 * by "Edit profile"; Cancel or a save closes it.
 */
function ProfileEditor({ onDone }: { onDone: () => void }) {
  const { user, updateProfile } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const initialName = user?.displayName ?? "";
  const initialAvatar = user?.avatarUrl ?? null;
  const [name, setName] = useState(initialName);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatar);
  const [busy, setBusy] = useState(false);
  const [nameFocused, setNameFocused] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const trimmed = name.trim();
  const nameChanged = trimmed !== initialName.trim();
  const avatarChanged = avatarUrl !== initialAvatar;
  const dirty = nameChanged || avatarChanged;
  const nameValid = trimmed.length >= 1 && trimmed.length <= 40;
  const canSave = dirty && nameValid && !busy;

  async function onPickPhoto() {
    try {
      const picked = await pickProfilePhoto();
      if (!picked) return;
      setSaveError(null);
      setAvatarUrl(picked.dataUrl);
    } catch {
      setSaveError("Couldn’t open that photo. Try a different photo or a screenshot.");
    }
  }

  async function onSave() {
    if (!canSave) return;
    try {
      setBusy(true);
      const patch: { displayName?: string; avatarUrl?: string | null } = {};
      if (nameChanged) patch.displayName = trimmed;
      if (avatarChanged) patch.avatarUrl = avatarUrl;
      await updateProfile(patch);
      // Standings rows build their avatar URL from the server's per-user
      // `avatarVersion`; refetch so the viewer's own rows pick it up now.
      if (avatarChanged) void queryClient.invalidateQueries({ queryKey: ["games"] });
      showToast({ message: "Profile updated", tone: "success" });
      setBusy(false);
      onDone();
    } catch (e) {
      setSaveError(errorMessage(e, "Could not save your profile. Try again."));
      setBusy(false);
    }
  }

  return (
    <View style={styles.editor} testID="you-editor">
      <View style={styles.identity}>
        <Avatar
          name={trimmed || user?.email || null}
          imageUrl={avatarUrl}
          size="xl"
          testID="profile-edit-avatar"
        />
        <View style={styles.identityText}>
          <TextAction
            testID="profile-photo-pick"
            label={avatarUrl ? "Change photo" : "Add a photo"}
            onPress={onPickPhoto}
          />
          {avatarUrl ? (
            <TextAction
              testID="profile-photo-remove"
              label="Remove photo"
              tone="secondary"
              onPress={() => setAvatarUrl(null)}
            />
          ) : null}
        </View>
      </View>
      <View style={styles.field}>
        <Text variant="label" tone="secondary">
          Display name
        </Text>
        <TextInput
          testID="profile-display-name"
          value={name}
          onChangeText={setName}
          onFocus={() => setNameFocused(true)}
          onBlur={() => setNameFocused(false)}
          placeholder="Your name"
          placeholderTextColor={tokens.text.secondary}
          autoComplete="name"
          maxLength={40}
          style={[styles.input, nameFocused && styles.inputFocused]}
          returnKeyType="done"
          onSubmitEditing={onSave}
        />
        {trimmed.length === 0 || name.length >= 30 ? (
          <View style={styles.hintRow}>
            {trimmed.length === 0 ? (
              <Text variant="caption" tone="secondary" style={styles.hintText}>
                Pick a name so friends can find you on the board.
              </Text>
            ) : null}
            {name.length >= 30 ? (
              <Text variant="caption" tone={name.length >= 40 ? "danger" : "secondary"}>
                {name.length}/40
              </Text>
            ) : null}
          </View>
        ) : null}
        {saveError ? (
          <Text variant="caption" tone="danger" testID="profile-save-error">
            {saveError}
          </Text>
        ) : null}
        <View style={styles.saveRow}>
          <Button
            testID="profile-save"
            label="Save changes"
            size="md"
            disabled={!canSave}
            loading={busy}
            onPress={onSave}
          />
          <Button
            testID="profile-discard"
            label="Cancel"
            variant="ghost"
            size="md"
            disabled={busy}
            onPress={onDone}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: tokens.space.sm,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.sm,
  },
  navSpacer: { width: 40, height: 40 },
  body: {
    paddingHorizontal: tokens.space.xl,
    paddingTop: tokens.space.lg,
    paddingBottom: tokens.space.xxl * 2,
    gap: tokens.space.xl,
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xl,
    paddingVertical: tokens.space.sm,
  },
  identityText: { flex: 1, minWidth: 0, gap: tokens.space.sm, alignItems: "flex-start" },
  editor: { gap: tokens.space.lg },
  field: { gap: tokens.space.sm },
  hintRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "flex-end",
    gap: tokens.space.md,
  },
  hintText: { flex: 1, minWidth: 0 },
  saveRow: { flexDirection: "row", gap: tokens.space.sm, paddingTop: tokens.space.xs },
  input: {
    ...bodyType(),
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.lg,
    paddingVertical: 14,
    color: tokens.text.primary,
    fontSize: tokens.font.size.lg,
    backgroundColor: tokens.bg.elevated,
  },
  inputFocused: {
    borderColor: tokens.neon.pink,
    ...(glow(tokens.neon.pinkGlow, 8) as TextStyle),
  },
  group: { gap: tokens.space.xs },
  sectionLabel: { ...sectionLabelType(), color: tokens.text.secondary },
  // Requests wait on you: the one label lit in the spotlight yellow.
  requestsLabel: { color: tokens.neon.yellow },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 52,
    marginHorizontal: -tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  rowHover: { backgroundColor: tokens.bg.surface },
  rowText: { flex: 1, minWidth: 0 },
  // Ghost button padding would indent the label past the row text; pull it back.
  signOutRow: {
    alignItems: "flex-start",
    marginLeft: -tokens.space.lg,
  },
});
