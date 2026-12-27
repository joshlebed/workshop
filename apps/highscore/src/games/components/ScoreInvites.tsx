import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { answerScoreInvite } from "../api/games";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { challengeMenuSearchRows, challengeMenuSearchShown, friendName } from "../lib/nudges";
import { useGamesRuntime } from "../runtime";
import type { SpoilerGate } from "../state/spoilers";
import { FriendAction, FriendRow } from "./FriendRow";
import { NoteBubble } from "./NoteBubble";
import { ReplyIndicator, replyActionLabel } from "./ReplyIndicator";
import { SearchField } from "./SearchField";
import { HiddenSpoiler } from "./Spoilers";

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

// The score is shared, but a note, report or reply belongs to a specific author.
export function CrossPostThreads({
  owner,
  people,
  compact = false,
  gate,
  onReplies,
  onReport,
  onEditNote,
  isMe,
}: {
  owner: Owner & Pick<GameStandingsEntry, "note" | "noteSpoiler" | "commentCount">;
  people: Authors;
  compact?: boolean;
  isMe: boolean;
  gate?: SpoilerGate;
  onReplies: (id: string) => void;
  onReport?: (person: Owner) => void;
  onEditNote?: () => void;
}) {
  const openProfile = useOpenProfile();
  const authors = [owner, ...people.flatMap((p) => (p.thread ? [{ ...p, ...p.thread }] : []))];
  return (
    <>
      {authors.map((person) => {
        const { userId, displayName, note, commentCount, noteSpoiler } = person;
        if (!note && !commentCount) return null;
        const mine = isMe && userId === owner.userId;
        const name = friendName(displayName);
        const prefix = compact ? "game-card" : "game-board";
        const report = onReport && !mine ? () => onReport(person) : undefined;
        return (
          <View key={userId} style={styles.thread}>
            <Text
              variant="caption"
              tone="secondary"
              numberOfLines={1}
              accessibilityRole="link"
              onPress={() => openProfile(userId)}
              style={styles.author}
            >
              {name}
            </Text>
            {note && noteSpoiler && gate ? (
              <HiddenSpoiler gate={gate} />
            ) : note ? (
              <View style={styles.shrink}>
                <NoteBubble
                  compact={compact}
                  note={note}
                  tagged={mine && noteSpoiler}
                  onPress={mine ? onEditNote : () => onReplies(userId)}
                  onLongPress={report}
                  accessibilityHint={mine ? undefined : "Open replies"}
                  accessibilityLabel={mine ? `Your note: ${note}` : `Note by ${name}: ${note}`}
                  testID={`${prefix}-note-${userId}`}
                />
              </View>
            ) : null}
            {commentCount != null && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={replyActionLabel(name, mine, commentCount)}
                hitSlop={8}
                style={styles.reply}
                onPress={() => onReplies(userId)}
                onLongPress={report}
              >
                <ReplyIndicator count={commentCount} testID={`${prefix}-replies-${userId}`} />
              </Pressable>
            )}
          </View>
        );
      })}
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
          Your score posts right away. Once friends accept, their friends and yours see one score
          with all your names. Only your friends see your note.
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

// The score already has a rank, body and author. Keep the decision on that
// row and disclose who will see it before a tap can publish anything.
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
  const [open, setOpen] = useState(false);
  const answer = useMutation({
    mutationFn: (accept: boolean) =>
      answerScoreInvite(inviteId, periodKey, entry.scoreValue, accept, token),
    onSuccess: (_, accepted) => {
      setOpen(false);
      if (accepted) showToast({ message: "Posted together" });
    },
    onError: (e) => showToast({ message: errorMessage(e), tone: "danger" }),
    onSettled: () => client.invalidateQueries({ queryKey: ["games"] }),
  });
  const label = `${friendName(entry.displayName)} invited you to post together`;
  return (
    <View testID="score-invite">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        accessibilityHint="Tap to respond. Long-press to report this score."
        onPress={() => setOpen(!open)}
        onLongPress={onReport}
        style={styles.invitation}
        hitSlop={{ top: 6, bottom: 6 }}
      >
        <PixelIcon name="users" size={16} color={tokens.neon.pinkTint} />
        <Text variant="caption" style={styles.inviteText} numberOfLines={2}>
          {label}
        </Text>
        <PixelIcon
          name={open ? "chevron-up" : "chevron-down"}
          size={16}
          color={tokens.neon.pinkTint}
        />
      </Pressable>
      {open && (
        <>
          <Text variant="caption" tone="secondary">
            Everyone’s friends will see one score with all your names.
            {addsGame ? " This also adds the game to My Games." : ""}
          </Text>
          <View style={styles.actions}>
            <FriendAction
              label="Post together"
              busy={answer.isPending && answer.variables}
              disabled={answer.isPending}
              onPress={() => answer.mutate(true)}
            />
            <FriendAction
              quiet
              label="Decline"
              busy={answer.isPending && !answer.variables}
              disabled={answer.isPending}
              onPress={() => answer.mutate(false)}
            />
          </View>
        </>
      )}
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
    alignItems: "center",
    alignSelf: "flex-start",
    gap: tokens.space.xs,
    minHeight: 32,
    maxWidth: "100%",
  },
  inviteText: { color: tokens.neon.pinkTint, flexShrink: 1 },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.space.sm,
    paddingVertical: tokens.space.sm,
  },
  shrink: { flexShrink: 1 },
  author: { maxWidth: "28%" },
  reply: { minWidth: 28, minHeight: 28, alignItems: "center", justifyContent: "center" },
  thread: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    marginTop: tokens.space.xs,
  },
});
