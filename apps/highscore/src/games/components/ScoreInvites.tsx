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
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, View } from "react-native";
import { Button, PixelIcon, Sheet, Text, tokens, useToast } from "../../theme";
import { challengeCandidatesKey, fetchChallengeCandidates } from "../api/challenges";
import { answerScoreInvite, removeScorePlayer } from "../api/games";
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

/** Management stays on the detail board. No invitations after posting. */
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
        <Sheet visible onRequestClose={close} testID="shared-score-sheet">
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
  return (
    !!entry.pendingInvites?.length &&
    !!entry.updatedAt &&
    Date.now() - Date.parse(entry.updatedAt) < 60_000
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
  onClose: () => void;
  onDone: (people: ChallengeCandidate[]) => void;
};

function InviteSheet({ target, onClose, selected, onDone }: InviteSheetProps) {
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
  const { withGame = [], withoutGame = [] } = candidates.data ?? {};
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
    <Sheet visible onRequestClose={onClose} testID="invite-teammates">
      <View style={styles.sheet}>
        <Text variant="title" accessibilityRole="header">
          Played together?
        </Text>
        <Text tone="secondary">
          Your score posts right away. Once friends accept, everyone’s friends see one score, your
          note and shared replies. Only you can edit or delete the score.
        </Text>
        {challengeMenuSearchShown(withGame.length + withoutGame.length) && (
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search friends"
            testID="teammate-search"
          />
        )}
        {chosen.length >= MAX_SCORE_INVITEES && (
          <Text tone="secondary">You can invite up to {MAX_SCORE_INVITEES} friends.</Text>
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
          <View>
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
                      disabled={!added && chosen.length >= MAX_SCORE_INVITEES}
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
          </View>
        )}
        <Button label="Done" variant="filled" onPress={() => onDone(chosen)} />
      </View>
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
  choose: {
    flexDirection: "row",
    alignSelf: "flex-start",
    alignItems: "center",
    gap: tokens.space.sm,
    minHeight: 44,
    maxWidth: "100%",
  },
  sheet: { gap: tokens.space.lg },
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
