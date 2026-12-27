import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import {
  formatScoreValue,
  type GameStandingsEntry,
  type ScoreInvite,
} from "@workshop/shared/games";
import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import type { ReportTarget } from "../../moderation/ReportSheet";
import { Button, PixelIcon, Sheet, Text, tokens, useToast } from "../../theme";
import { challengeCandidatesKey, fetchChallengeCandidates } from "../api/challenges";
import { answerScoreInvite, inviteTeammate } from "../api/games";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { challengeMenuSearchRows, challengeMenuSearchShown, friendName } from "../lib/nudges";
import { useGamesRuntime } from "../runtime";
import { FriendAction, FriendRow } from "./FriendRow";
import { SearchField } from "./SearchField";

export function PlayedWith({
  people,
  compact = false,
}: {
  people: NonNullable<GameStandingsEntry["playedWith"]>;
  compact?: boolean;
}) {
  const openProfile = useOpenProfile();
  return (
    <View style={styles.credit}>
      <PixelIcon name="users" size={16} color={tokens.text.secondary} />
      <Text
        variant="caption"
        tone="secondary"
        style={styles.shrink}
        numberOfLines={compact ? 1 : undefined}
      >
        {people.length ? "Played with " : "Played together"}
        {people.map(({ userId, displayName }, index) => (
          <Text key={userId} variant="caption" tone="secondary">
            {index ? ", " : ""}
            <Text
              variant="caption"
              style={styles.link}
              accessibilityRole="link"
              onPress={() => openProfile(userId)}
            >
              {friendName(displayName)}
            </Text>
          </Text>
        ))}
      </Text>
    </View>
  );
}

interface InviteTarget {
  gameId: string;
  title: string;
  periodKey: string;
  updatedAt: string;
}

// Friends playing side by side should see the second score land without
// leaving the board. Only poll the screen that sent an invite, for one minute.
export function useScoreInvites() {
  const [target, openInvite] = useState<InviteTarget | null>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const focused = useIsFocused();
  useEffect(() => {
    if (!sentAt) return;
    const timer = setTimeout(() => setSentAt(null), 60_000);
    return () => clearTimeout(timer);
  }, [sentAt]);
  return {
    openInvite,
    poll: focused && sentAt ? 6000 : (false as const),
    sheet: target && (
      <InviteSheet
        target={target}
        onClose={() => openInvite(null)}
        onSent={() => setSentAt(Date.now())}
      />
    ),
  };
}

function InviteSheet({
  target,
  onClose,
  onSent,
}: {
  target: InviteTarget;
  onClose: () => void;
  onSent: () => void;
}) {
  const { token } = useGamesRuntime();
  const openProfile = useOpenProfile();
  const [search, setSearch] = useState("");
  const [sent, setSent] = useState<string[]>([]);
  const { gameId, title, periodKey, updatedAt } = target;
  const candidates = useQuery({
    queryKey: challengeCandidatesKey(gameId, periodKey),
    queryFn: () => fetchChallengeCandidates(gameId, periodKey, token),
    staleTime: 0,
  });
  const send = useMutation({
    mutationFn: (id: string) => inviteTeammate(gameId, periodKey, updatedAt, id, token),
    onSuccess: (_, id) => {
      setSent((prev) => [...prev, id]);
      onSent();
    },
    onError: () => void candidates.refetch(),
  });
  const { withGame = [], withoutGame = [] } = candidates.data ?? {};
  const people = challengeMenuSearchRows(withGame, withoutGame, search) ?? [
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
          Invite friends to post your {title} result today. Once they accept, mutual friends will
          see who played together. Your note stays on your post.
        </Text>
        {challengeMenuSearchShown(withGame.length + withoutGame.length) && (
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search friends"
            testID="teammate-search"
          />
        )}
        {send.isError && (
          <Text tone="danger" accessibilityRole="alert">
            {errorMessage(send.error)}
          </Text>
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
              const invited = person.invitedToScore || sent.includes(person.id);
              const label = invited ? "Invited" : "Invite";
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
                      disabled={invited || send.isPending}
                      busy={send.isPending && send.variables === person.id}
                      onPress={() => send.mutate(person.id)}
                    />
                  }
                />
              );
            })}
          </View>
        )}
        {sent.length > 0 && (
          <Text variant="label" tone="success" accessibilityLiveRegion="polite">
            Invite sent. Ask your friends to refresh Home to join.
          </Text>
        )}
        <Button label="Done" variant="secondary" onPress={onClose} />
      </View>
    </Sheet>
  );
}

export function ScoreInviteBanner({
  invite,
  periodKey,
  onReport,
}: {
  invite: ScoreInvite;
  periodKey: string;
  onReport: (target: ReportTarget) => void;
}) {
  const { token } = useGamesRuntime();
  const client = useQueryClient();
  const openProfile = useOpenProfile();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState(false);
  const { senderId, displayName, title, scoreValue, scoreUnit, gameId } = invite;
  const answer = useMutation({
    mutationFn: (accept: boolean) =>
      answerScoreInvite(invite.id, periodKey, scoreValue, accept, token),
    onSuccess: (_, accepted) => {
      setOpen(false);
      if (accepted) showToast({ message: `Posted together · ${title}` });
    },
    onError: (e) => showToast({ message: errorMessage(e), tone: "danger" }),
    onSettled: () => client.invalidateQueries({ queryKey: ["games"] }),
  });
  return (
    <View style={styles.banner} testID="score-invite">
      <PixelIcon name="users" size={24} color={tokens.neon.pinkTint} />
      <View style={styles.message}>
        <Text variant="label" numberOfLines={2}>
          <Text
            variant="label"
            style={styles.link}
            onPress={() => openProfile(senderId)}
            accessibilityRole="link"
          >
            {friendName(displayName)}
          </Text>
          {" invited you to post together"}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {title} · Today
        </Text>
      </View>
      <Button label="Review" size="md" onPress={() => setOpen(true)} disabled={answer.isPending} />
      <Sheet
        visible={open}
        onRequestClose={() => setOpen(false)}
        onClosed={() => {
          if (report) {
            setReport(false);
            onReport({ userId: senderId, name: displayName, kind: "score", gameId, periodKey });
          }
        }}
      >
        <View style={styles.sheet}>
          <Text variant="title" accessibilityRole="header">
            Post together?
          </Text>
          <Text tone="secondary">
            Post today’s result to your friends and add {title} to My Games. Mutual friends will see
            you played with{" "}
            <Text
              style={styles.link}
              accessibilityRole="link"
              onPress={() => {
                setOpen(false);
                openProfile(senderId);
              }}
            >
              {friendName(displayName)}
            </Text>
            .
          </Text>
          <View style={styles.result}>
            <View style={styles.line}>
              <Text variant="game" style={styles.shrink}>
                {title.toUpperCase()}
              </Text>
              {scoreValue !== null && (
                <Text variant="score">{formatScoreValue(scoreValue, scoreUnit)}</Text>
              )}
            </View>
            <Text selectable>{invite.scoreRaw}</Text>
          </View>
          <View style={styles.line}>
            <Button
              label="Decline"
              variant="secondary"
              style={styles.flex}
              disabled={answer.isPending}
              onPress={() => answer.mutate(false)}
            />
            <Button
              label="Post together"
              variant="filled"
              style={styles.flex}
              loading={answer.isPending && answer.variables}
              disabled={answer.isPending}
              onPress={() => answer.mutate(true)}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setReport(true);
              setOpen(false);
            }}
            style={styles.report}
          >
            <Text variant="label" tone="secondary">
              Report score
            </Text>
          </Pressable>
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: tokens.space.lg },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    justifyContent: "space-between",
  },
  result: {
    backgroundColor: tokens.bg.canvas,
    padding: tokens.space.lg,
    gap: tokens.space.md,
    borderRadius: tokens.radius.sm,
  },
  flex: { flexGrow: 1, flexShrink: 1 },
  shrink: { flexShrink: 1 },
  link: { color: tokens.neon.pinkTint },
  credit: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    marginTop: tokens.space.xs,
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    backgroundColor: tokens.bg.elevated,
    padding: tokens.space.md,
    borderRadius: tokens.radius.sm,
    marginVertical: tokens.space.sm,
    marginHorizontal: tokens.space.md,
  },
  message: { flex: 1, gap: tokens.space.xs },
  report: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
