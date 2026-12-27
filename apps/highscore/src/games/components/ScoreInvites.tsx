import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { fetchFriends } from "@workshop/api-client/friends";
import {
  type ChallengeCandidate,
  type GameStandingsEntry,
  MAX_SCORE_INVITEES,
  normalizeGameUrl,
} from "@workshop/shared/games";
import { useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, PixelIcon, Sheet, Text, tokens, useToast } from "../../theme";
import { challengeCandidatesKey, fetchChallengeCandidates } from "../api/challenges";
import { answerScoreInvite, inviteScorePlayers, removeScorePlayer } from "../api/games";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { challengeMenuSearchRows, challengeMenuSearchShown, friendName } from "../lib/nudges";
import { useGamesRuntime } from "../runtime";
import { FriendAction, FriendRow } from "./FriendRow";
import { SearchField } from "./SearchField";

type Authors = NonNullable<GameStandingsEntry["playedWith"]>;
type Owner = Pick<GameStandingsEntry, "userId" | "displayName">;

export function CrossPostNames({ owner, people }: { owner: Owner; people: Authors }) {
  const openProfile = useOpenProfile();
  return (
    <Text variant="label" style={styles.shrink} testID="crosspost-names">
      {[owner, ...people].map(({ userId, displayName }, index) => (
        <Text key={userId} variant="label" tone="secondary">
          {index === 0 ? "" : index === people.length ? " & " : ", "}
          <Text variant="label" accessibilityRole="link" onPress={() => openProfile(userId)}>
            {friendName(displayName)}
          </Text>
        </Text>
      ))}
      {people.length === 0 ? " · Played together" : ""}
    </Text>
  );
}

function refreshScores(client: QueryClient) {
  return Promise.all(
    ["games", "friends", "game-score-check"].map((key) =>
      client.invalidateQueries({ queryKey: [key] }),
    ),
  );
}

/** Management stays on the detail board. */
export function SharedScoreActions({
  entry,
  gameId,
  periodKey,
}: {
  entry: GameStandingsEntry;
  gameId: string;
  periodKey: string;
}) {
  const { user, token } = useGamesRuntime();
  const client = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Owner | null>(null);
  const insets = useSafeAreaInsets();
  const owner = user?.id === entry.userId;
  const name = friendName(entry.displayName);
  const remove = useMutation({
    mutationFn: (id: string) => removeScorePlayer(gameId, periodKey, entry.userId, id, token),
    onSuccess: () => {
      setOpen(false);
      setSelected(null);
      showToast({ message: owner ? "Player removed" : "You left the score" });
    },
    onError: (e) => showToast({ message: errorMessage(e), tone: "danger" }),
    onSettled: () => refreshScores(client),
  });
  const close = () => {
    setOpen(false);
    setSelected(null);
  };
  if (!user || !entry.playedWith?.length) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        testID="shared-score-actions"
        style={styles.choose}
        onPress={() => setOpen(true)}
      >
        <Text variant="caption" tone="link">
          {owner ? "Manage players" : "Leave shared score"}
        </Text>
      </Pressable>
      {open && (
        <Sheet
          visible
          onRequestClose={close}
          topInset={insets.top}
          scrollable={false}
          testID="shared-score-sheet"
        >
          <View style={styles.sheet}>
            <Text variant="title" accessibilityRole="header">
              {owner
                ? selected
                  ? `Remove ${friendName(selected.displayName)}?`
                  : "Manage players"
                : "Leave shared score?"}
            </Text>
            {owner && !selected ? (
              <>
                <Text tone="secondary">
                  You posted this score. Edits apply to everyone. Removing a player takes the score
                  out of their history and can break their streak.
                </Text>
                <ScrollView style={styles.list} bounces={false}>
                  {entry.playedWith.map((person) => (
                    <View style={styles.player} key={person.userId}>
                      <Text style={styles.shrink} variant="label">
                        {friendName(person.displayName)}
                      </Text>
                      <FriendAction
                        label="Remove"
                        quiet
                        accessibilityLabel={`Remove ${friendName(person.displayName)} from score`}
                        onPress={() => setSelected(person)}
                      />
                    </View>
                  ))}
                </ScrollView>
                <Button label="Done" variant="secondary" onPress={close} />
              </>
            ) : (
              <>
                <Text tone="secondary">
                  {selected
                    ? `${friendName(selected.displayName)} will lose credit for this play. Your score and its replies will stay.`
                    : `${name} keeps the score and its replies. You’ll lose credit for this play, which may break your streak.`}
                </Text>
                <Button
                  label={owner ? "Remove player" : "Leave score"}
                  variant="filled"
                  loading={remove.isPending}
                  onPress={() => remove.mutate(selected?.userId ?? user.id)}
                />
                <Button label="Cancel" variant="secondary" onPress={close} />
              </>
            )}
          </View>
        </Sheet>
      )}
    </>
  );
}

// Only the sender sees this status. It never participates in ranking or
// appears in the public byline.
export function PendingInvites({
  people,
}: {
  people: NonNullable<GameStandingsEntry["pendingInvites"]>;
}) {
  const openProfile = useOpenProfile();
  return (
    <Text variant="caption" tone="secondary" testID="pending-invites">
      Waiting for{" "}
      {people.map(({ userId, displayName }, i) => (
        <Text key={userId} variant="caption" tone="secondary">
          {i > 0 ? ", " : ""}
          <Text
            variant="caption"
            tone="link"
            accessibilityRole="link"
            onPress={() => openProfile(userId)}
          >
            {friendName(displayName)}
          </Text>
        </Text>
      ))}
    </Text>
  );
}

export function awaitingAcceptance(entry: GameStandingsEntry) {
  // The score may have been posted hours before the invitation. Older
  // cached entries only have the original score timestamp.
  return (
    entry.pendingInvites?.some(({ invitedAt }) => {
      const sent = invitedAt ?? entry.updatedAt;
      return !!sent && Date.now() - Date.parse(sent) < 60_000;
    }) ?? false
  );
}

type DraftTarget = {
  gameId: string | null;
  url?: string;
  title: string;
  periodKey: string;
};

// Never carry a selection into a different game, day, or a fresh paste.
// Changes inside the picker are tentative until Done. Nothing goes over
// the wire until the score write succeeds.
export function useDraftInvites(target: DraftTarget | null) {
  // Recognition can fill in a catalog ID after the first URL match.
  const scope = target?.url ? normalizeGameUrl(target.url) : target?.gameId;
  const key = target ? `${target.periodKey}:${scope ?? target.title}` : null;
  const [draft, setDraft] = useState<{
    key: string | null;
    people: ChallengeCandidate[];
    open: boolean;
  }>({ key, people: [], open: false });
  if (draft.key !== key) setDraft({ key, people: [], open: false });
  const selected = draft.key === key ? draft.people : [];
  const label = selected.length
    ? `Invite ${selected.map((p) => friendName(p.displayName)).join(", ")}`
    : "Played together?";
  const color = selected.length ? tokens.neon.pinkTint : tokens.text.secondary;
  return {
    inviteeIds: selected.length ? selected.map((person) => person.id) : undefined,
    control: target && (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={selected.length ? `Change invitations: ${label}` : "Played together?"}
          accessibilityHint="Choose friends to invite when you post"
          onPress={() => {
            Keyboard.dismiss();
            setDraft({ ...draft, open: true });
          }}
          style={styles.choose}
          testID="score-choose-teammates"
        >
          <PixelIcon name="users" size={24} color={color} />
          <Text variant="label" numberOfLines={2} style={{ color, flexShrink: 1 }}>
            {label}
          </Text>
        </Pressable>
        {draft.open && (
          <InviteSheet
            target={target}
            selected={selected}
            onClose={() => setDraft({ ...draft, open: false })}
            onDone={(people) => setDraft({ key, people, open: false })}
          />
        )}
      </>
    ),
  };
}

type InviteSheetProps = {
  target: DraftTarget;
  selected: ChallengeCandidate[];
  excluded?: Authors;
  sending?: boolean;
  problem?: string;
  onClose: () => void;
  onDone: (people: ChallengeCandidate[]) => void;
};

/** Invite against the displayed revision, without parsing or reposting it. */
export function PostedScoreInvites({
  entry,
  gameId,
  periodKey,
  title,
}: {
  entry: GameStandingsEntry;
  gameId: string;
  periodKey: string;
  title: string;
}) {
  const { token, user } = useGamesRuntime();
  const client = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const send = useMutation({
    mutationFn: ({ people, updatedAt }: { people: ChallengeCandidate[]; updatedAt: string }) =>
      inviteScorePlayers(
        gameId,
        periodKey,
        updatedAt,
        people.map((p) => p.id),
        token,
      ),
    onSuccess: (_, input) => {
      setOpen(false);
      showToast({ message: input.people.length === 1 ? "Invitation sent" : "Invitations sent" });
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["games"] }),
  });
  const excluded = [...(entry.playedWith ?? []), ...(entry.pendingInvites ?? [])];
  if (user?.id !== entry.userId || !entry.updatedAt || excluded.length >= MAX_SCORE_INVITEES)
    return null;
  const updatedAt = entry.updatedAt;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          Keyboard.dismiss();
          send.reset();
          setOpen(true);
        }}
        style={styles.choose}
        testID="invite-on-score"
      >
        <PixelIcon name="users" size={24} color={tokens.text.secondary} />
        <Text variant="caption" tone="secondary">
          {excluded.length ? "Invite more friends" : "Played together?"}
        </Text>
      </Pressable>
      {open && (
        <InviteSheet
          key={updatedAt}
          target={{ gameId, periodKey, title }}
          selected={[]}
          onClose={() => setOpen(false)}
          excluded={excluded}
          sending={send.isPending}
          problem={send.error ? errorMessage(send.error) : undefined}
          onDone={(people) => send.mutate({ people, updatedAt })}
        />
      )}
    </>
  );
}

function InviteSheet({
  target,
  onClose,
  selected,
  onDone,
  excluded,
  sending,
  problem,
}: InviteSheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const posted = !!excluded;
  const limit = MAX_SCORE_INVITEES - (excluded?.length ?? 0);

  const { token, user } = useGamesRuntime();
  const openProfile = useOpenProfile();
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState(selected);
  const { gameId, periodKey } = target;
  const candidates = useQuery({
    queryKey: gameId
      ? challengeCandidatesKey(gameId, periodKey)
      : ["draft-invite-friends", user?.id],
    queryFn: async () => {
      if (gameId) return fetchChallengeCandidates(gameId, periodKey, token);
      // A catalog match by URL can precede creation of the game itself.
      const { friends } = await fetchFriends(token);
      return {
        withGame: [],
        withoutGame: friends.map(
          (f): ChallengeCandidate => ({
            id: f.userId,
            displayName: f.displayName,
            avatarVersion: f.avatarVersion ?? null,
            challenged: false,
          }),
        ),
      };
    },
    staleTime: 0,
  });
  const skip = new Set(excluded?.map((p) => p.userId));
  const withGame = (candidates.data?.withGame ?? []).filter((p) => !skip.has(p.id));
  const withoutGame = (candidates.data?.withoutGame ?? []).filter((p) => !skip.has(p.id));
  // Someone may have posted since they were chosen. Keep their Remove
  // button available when reopening the picker.
  const eligible = new Set([...withGame, ...withoutGame].map((person) => person.id));
  const unavailable = chosen.filter((person) => !eligible.has(person.id));
  const people = challengeMenuSearchRows([...unavailable, ...withGame], withoutGame, search) ?? [
    ...unavailable,
    ...withGame,
    ...withoutGame,
  ];
  return (
    <Sheet
      visible
      onRequestClose={onClose}
      testID="invite-teammates"
      scrollable={false}
      topInset={insets.top + tokens.space.sm}
      contentStyle={{
        gap: tokens.space.md,
        paddingBottom: Math.max(insets.bottom, tokens.space.lg),
      }}
    >
      {/* The header and search must stay reachable when the list fills the
          phone or iOS raises the keyboard. Only the friends scroll. */}
      <View style={styles.pickerHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel invitations"
          style={styles.close}
          onPress={onClose}
        >
          <PixelIcon name="close" size={16} color={tokens.text.secondary} />
        </Pressable>
        <Text variant="heading" accessibilityRole="header" style={styles.pickerTitle}>
          Played together?
        </Text>
        <Button
          label={posted ? "Invite" : "Done"}
          testID="invite-confirm"
          variant="filled"
          loading={sending}
          disabled={posted && chosen.length === 0}
          onPress={() => {
            Keyboard.dismiss();
            onDone(chosen);
          }}
        />
      </View>
      <Text variant="label" tone="secondary">
        {posted ? "" : "Your score posts right away. "}Once friends accept, everyone’s friends see
        the score, your note and shared replies. Only you can edit or delete it.
      </Text>
      {challengeMenuSearchShown(withGame.length + withoutGame.length) && (
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Search friends"
          testID="teammate-search"
        />
      )}
      {problem ? (
        <Text tone="danger">{problem}</Text>
      ) : (
        chosen.length >= limit && (
          <Text tone="secondary">You can invite up to {MAX_SCORE_INVITEES} friends.</Text>
        )
      )}
      {candidates.isPending ? (
        <ActivityIndicator color={tokens.neon.pink} />
      ) : candidates.isError ? (
        <Button
          label="Retry loading friends"
          variant="secondary"
          onPress={() => void candidates.refetch()}
        />
      ) : people.length === 0 ? (
        <Text tone="secondary">
          {search.trim()
            ? "No matching friends."
            : "Only friends who haven’t posted this game today can join."}
        </Text>
      ) : (
        <ScrollView
          style={[styles.list, { maxHeight: height * 0.55 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          bounces={false}
          testID="invite-friends-list"
        >
          {people.map((person) => {
            const added = chosen.some((p) => p.id === person.id);
            const label = added ? "Remove" : "Add";
            return (
              <FriendRow
                key={person.id}
                person={{
                  userId: person.id,
                  displayName: person.displayName,
                  avatarVersion: person.avatarVersion,
                }}
                onPress={() => {
                  onClose();
                  openProfile(person.id);
                }}
                action={
                  <FriendAction
                    label={label}
                    accessibilityLabel={`${label} ${friendName(person.displayName)}`}
                    disabled={sending || (!added && chosen.length >= limit)}
                    quiet={added}
                    onPress={() => {
                      setChosen(
                        added ? chosen.filter((p) => p.id !== person.id) : [...chosen, person],
                      );
                    }}
                  />
                }
              />
            );
          })}
        </ScrollView>
      )}
    </Sheet>
  );
}

// Match incoming friend requests. Both answers are available on the score itself.
export function ScoreInvitation({
  inviteId,
  entry,
  periodKey,
  addsGame,
  onReport,
}: {
  inviteId: string;
  entry: Pick<GameStandingsEntry, "displayName" | "scoreValue">;
  periodKey: string;
  addsGame: boolean;
  onReport: () => void;
}) {
  const { token } = useGamesRuntime();
  const client = useQueryClient();
  const { showToast } = useToast();
  const answer = useMutation({
    mutationFn: (accept: boolean) =>
      answerScoreInvite(inviteId, periodKey, entry.scoreValue, accept, token),
    onSuccess: (_, accepted) => {
      if (accepted) showToast({ message: "Posted together" });
    },
    onError: (e) => showToast({ message: errorMessage(e), tone: "danger" }),
    onSettled: () => refreshScores(client),
  });
  const name = friendName(entry.displayName);
  const label = `${name} invited you to post together`;
  return (
    <View style={styles.invitation} testID="score-invite">
      <Pressable
        accessibilityRole="text"
        tabIndex={-1}
        accessibilityLabel={label}
        accessibilityHint={`Accepting shares this score with everyone’s friends. ${name} can edit or delete it for everyone.${addsGame ? " It also adds the game to My Games." : ""} Long-press to report this score.`}
        onLongPress={onReport}
        style={styles.inviteLabel}
      >
        <Text variant="caption" tone="secondary">
          {label}
        </Text>
      </Pressable>
      <View style={styles.actions}>
        <FriendAction
          label="Accept"
          accessibilityLabel={`Accept invitation to post with ${name}`}
          busy={answer.isPending && answer.variables}
          disabled={answer.isPending}
          onPress={() => answer.mutate(true)}
        />
        <FriendAction
          quiet
          label="Decline"
          accessibilityLabel={`Decline invitation from ${name}`}
          busy={answer.isPending && !answer.variables}
          disabled={answer.isPending}
          onPress={() => answer.mutate(false)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pickerHeader: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  pickerTitle: { flex: 1 },
  close: { width: 44, height: 44, marginLeft: -12, alignItems: "center", justifyContent: "center" },
  list: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  choose: {
    flexDirection: "row",
    alignSelf: "flex-start",
    alignItems: "center",
    gap: tokens.space.sm,
    minHeight: 44,
    maxWidth: "100%",
  },
  sheet: { flexShrink: 1, gap: tokens.space.lg },
  invitation: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingVertical: tokens.space.xs,
  },
  inviteLabel: { flexGrow: 1, flexBasis: 100, minWidth: 0, maxWidth: 224, cursor: "auto" },
  actions: { flexDirection: "row", gap: tokens.space.xs },
  shrink: { flexShrink: 1 },
  player: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.space.sm,
  },
});
