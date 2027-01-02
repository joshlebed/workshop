// One row of the game page's standings (`BoardStandings`), and the only file
// to open for how a posted score looks there.

import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { Game, GameStandingsEntry } from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import { formatRelative } from "@workshop/ui";
import { type ReactNode, type Ref, useState } from "react";
import { Platform, Pressable, StyleSheet, View, type ViewInstance } from "react-native";
import { Avatar, PixelIcon, scoreType, shareTextType, Text, tokens } from "../../../theme";
import { NoteBubble } from "../../components/NoteBubble";
import {
  ReplyIndicator,
  replyActionLabel,
  showReplyIndicator,
} from "../../components/ReplyIndicator";
import { CrossPostNames, PendingInvites } from "../../components/ScoreInvites";
import { HiddenSpoiler } from "../../components/Spoilers";
import { type PokeRowStatus, pokeHandLabel } from "../../lib/nudges";
import { scoreByline } from "../../lib/scoreByline";
import { scoreLineLabel } from "../../lib/scoreCheck";
import { summarizeGameScoreBody } from "../../lib/scoresSummary";
import type { SpoilerGate } from "../../state/spoilers";

interface BoardRowProps {
  rowRef?: Ref<ViewInstance>;
  sharedActions?: ReactNode;
  onThread: (id: string) => void;
  reportAuthor: (person: Pick<GameStandingsEntry, "userId" | "displayName">) => void;
  entry: GameStandingsEntry;
  game: Pick<Game, "title" | "url" | "summarySpec" | "hasFormatter" | "scoreUnit">;
  /** Teach v2 is on for the viewer: every read row states its score. */
  teachAvailable: boolean;
  hiddenNote?: SpoilerGate;
  isMe: boolean;
  myAvatarUrl?: string | null;
  /** My row only: the pencil left of the score box opens the editor. */
  onEdit?: () => void;
  invitation?: ReactNode;
  showPending?: boolean;
  /** My row only: tapping my note opens the editor with the note focused. */
  onEditNote?: () => void;
  /** Tap the avatar or name → that player's profile. */
  onPressPlayer?: (userId: string) => void;
  /** A friend's row: whether (and how) the poke hand shows. */
  nudge?: PokeRowStatus;
  onNudge?: () => void;
  /** A lit hand was a challenge (sent before they posted), not a poke. */
  nudgeChallenged?: boolean;
  /** Other rows have hands, so a row without one (or a pencil) keeps the space. */
  handSlot?: boolean;
}

/**
 * One score on the board: rank, who, the share text, the boxed score and the
 * note. Mirrors the home card's rows. A shared score has one row with every
 * player in its byline; `entry.userId` stays its owner.
 */
export function BoardRow({
  rowRef,
  sharedActions,
  onThread,
  reportAuthor,
  entry,
  game,
  teachAvailable,
  hiddenNote,
  isMe,
  myAvatarUrl,
  onEdit,
  showPending,
  invitation,
  onEditNote,
  onPressPlayer,
  nudge = "hidden",
  onNudge,
  nudgeChallenged = false,
  handSlot = false,
}: BoardRowProps) {
  const players = scoreByline(entry);
  const primary = players[0];
  const name = primary.displayName ?? "Someone";
  // Same distillation as the home card (and the Lists clipboard recap): a
  // URL-only share formats to nothing → show "Played" rather than the link.
  const body = summarizeGameScoreBody(game, entry);
  // "adjusted": the player picked this score and the game's parser reads the
  // text differently. Tapping it shows the text as it was posted.
  const [showOriginal, setShowOriginal] = useState(false);
  const picked = scoreLineLabel(entry, game, teachAvailable);
  const scoreValue =
    entry.scoreValue != null && Number.isFinite(entry.scoreValue) ? entry.scoreValue : null;
  const openPlayer = onPressPlayer ? () => onPressPlayer(primary.userId) : undefined;
  const onReplies = entry.commentCount == null ? undefined : () => onThread(entry.userId);
  const onReport = isMe ? undefined : () => reportAuthor(entry);
  const count = entry.commentCount ?? 0;
  const replyLabel = replyActionLabel(name, isMe, count);
  const indicator =
    onReplies && showReplyIndicator(entry.commentCount, entry.note, isMe) ? (
      <View style={styles.indicator}>
        <ReplyIndicator count={count} testID={`game-board-replies-${entry.userId}`} />
      </View>
    ) : null;
  // The accessible action lives on the share text. The row remains a larger
  // tap target without swallowing profile, edit or poke controls on iOS.
  return (
    <View ref={rowRef} style={styles.entry} testID={`game-board-row-${entry.userId}`}>
      <Pressable
        // On iOS an accessible Pressable is one element that swallows its
        // children, so VoiceOver could not reach the poke hand, the profile
        // or the edit button inside a row. Native opts the row out; its
        // long-press (report) still fires from a double-tap-and-hold on it.
        accessible={Platform.OS === "web" ? undefined : false}
        style={({ pressed }) => [
          styles.entryBox,
          (isMe || !!sharedActions) && styles.entryLineMe,
          pressed && onReplies && styles.pressedEntry,
        ]}
        onPress={onReplies}
        onLongPress={onReport}
        // Not `disabled` on my own row: on web that marks every control
        // inside (edit, the note) as disabled to assistive tech.
        focusable={false}
        accessibilityHint={onReport ? "Long-press to report this score" : undefined}
        testID={`game-board-score-row-${entry.userId}`}
      >
        <View style={styles.entryLine}>
          <View style={styles.entryMain}>
            {/* Rank · avatar · "Name · 3h ago" on one centred line… */}
            <View style={styles.entryHead}>
              <View style={styles.rankSlot}>
                <Text
                  style={
                    entry.rank == null
                      ? styles.rankDot
                      : [styles.rankText, entry.rank === 1 && styles.rankTextTop1]
                  }
                >
                  {entry.rank ?? "·"}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View ${name}'s profile`}
                onPress={openPlayer}
                disabled={!openPlayer}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.entryAvatar,
                  pressed && styles.entryIdentityPressed,
                ]}
                testID={`game-board-player-${primary.userId}`}
              >
                <Avatar
                  name={primary.displayName}
                  imageUrl={
                    myAvatarUrl ?? userAvatarImageUrl(primary.userId, primary.avatarVersion)
                  }
                  size="sm"
                />
              </Pressable>
              <View style={styles.entryHeadName}>
                {entry.playedWith ? (
                  <CrossPostNames players={players} />
                ) : (
                  <Pressable
                    onPress={openPlayer}
                    disabled={!openPlayer}
                    style={({ pressed }) => [
                      styles.entryNamePress,
                      pressed && styles.entryIdentityPressed,
                    ]}
                  >
                    <Text variant="label" style={styles.entryName} numberOfLines={1}>
                      {name}
                    </Text>
                  </Pressable>
                )}
                {entry.updatedAt ? (
                  <Text variant="caption" tone="muted" numberOfLines={1} style={styles.entryAgo}>
                    · {formatRelative(entry.updatedAt)}
                  </Text>
                ) : null}
              </View>
            </View>
            {/* …then the share text, indented under the name. */}
            <View style={styles.entryBody}>
              <Pressable
                accessible={!!onReplies}
                focusable={!!onReplies}
                accessibilityRole={onReplies ? "button" : undefined}
                accessibilityLabel={
                  onReplies
                    ? `${replyLabel}. ${scoreValue === null ? "Played" : formatScoreValue(scoreValue, game.scoreUnit)}`
                    : undefined
                }
                accessibilityHint={onReport ? "Long-press to report this score" : undefined}
                onPress={onReplies}
                onLongPress={onReport}
                style={({ pressed }) => (pressed && onReplies ? styles.entryIdentityPressed : null)}
              >
                <Text
                  style={[styles.scoreText, body ? null : styles.scoreTextMuted]}
                  testID={`game-board-score-${entry.userId}`}
                >
                  {body ?? "Played"}
                </Text>
              </Pressable>
              {/* A picked score is not necessarily legible in the text above, so
                say what counts — and flag it while the parser reads otherwise. */}
              {picked ? (
                <View style={styles.pickedRow}>
                  <Text variant="caption" tone="muted" testID={`game-board-picked-${entry.userId}`}>
                    {picked}
                  </Text>
                  {entry.adjusted ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Adjusted score. Show the original text"
                      onPress={() => setShowOriginal((shown) => !shown)}
                      hitSlop={8}
                      testID={`game-board-adjusted-${entry.userId}`}
                    >
                      <Text variant="caption" tone="muted" style={styles.adjustedLabel}>
                        adjusted
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
              {entry.adjusted && showOriginal ? (
                <Text
                  style={[styles.scoreText, styles.scoreTextMuted]}
                  testID={`game-board-original-${entry.userId}`}
                >
                  {entry.scoreRaw}
                </Text>
              ) : null}
            </View>
          </View>
          {onEdit ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit your score"
              onPress={onEdit}
              testID="game-board-edit-score"
              hitSlop={8}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                styles.editBtn,
                (pressed || hovered) && styles.editBtnHover,
              ]}
            >
              <PixelIcon name="pencil" size={16} color={tokens.text.secondary} />
            </Pressable>
          ) : null}
          {nudge !== "hidden" ? (
            <PokeHand
              status={nudge}
              challenged={nudgeChallenged}
              name={name}
              onPress={onNudge}
              testID={`game-board-nudge-${entry.userId}`}
            />
          ) : handSlot && !onEdit ? (
            <View style={styles.editBtn} />
          ) : null}
          {scoreValue !== null ? (
            <View style={styles.scoreBox} testID={`game-board-value-${entry.userId}`}>
              <Text style={styles.scoreBoxText}>
                {formatScoreValue(scoreValue, game.scoreUnit)}
              </Text>
            </View>
          ) : null}
        </View>
        {/* Below the whole row, so the score box stays level with the share text. */}
        {/* The player's note: context, never part of the score. Mine opens
            the editor, where the note field is. */}
        {entry.note || indicator ? (
          <View style={styles.noteSlot}>
            {hiddenNote ? (
              <HiddenSpoiler gate={hiddenNote} />
            ) : entry.note ? (
              <View style={styles.bubble}>
                <NoteBubble
                  note={entry.note}
                  tagged={isMe && entry.noteSpoiler}
                  onPress={onEditNote}
                  accessibilityLabel={
                    onEditNote
                      ? `Your ${entry.noteSpoiler ? "spoiler " : ""}note: ${entry.note}`
                      : `Note: ${entry.note}`
                  }
                  testID={`game-board-note-${entry.userId}`}
                />
              </View>
            ) : null}
            {indicator}
          </View>
        ) : null}
      </Pressable>
      {sharedActions && <View style={styles.entryBody}>{sharedActions}</View>}
      {invitation && <View style={styles.entryBody}>{invitation}</View>}
      {showPending && entry.pendingInvites && (
        <View style={styles.entryBody}>
          <PendingInvites people={entry.pendingInvites} />
        </View>
      )}
    </View>
  );
}

/**
 * The poke hand: a quiet pointing hand just left of the score box, the
 * small 16 glyph; the pencil on my own row matches, both in the same 28pt
 * box (44pt with the slop). It lights up once sent; with none left it still
 * takes a tap, which toasts that the day's allowance is used up.
 */
function PokeHand({
  status,
  challenged,
  name,
  onPress,
  testID,
}: {
  status: Exclude<PokeRowStatus, "hidden">;
  challenged: boolean;
  name: string;
  onPress?: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pokeHandLabel(name, status, challenged)}
      aria-disabled={status === "sent"}
      onPress={onPress}
      disabled={status === "sent"}
      testID={testID}
      hitSlop={8}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.editBtn,
        status !== "sent" && (pressed || hovered) && styles.editBtnHover,
      ]}
    >
      {/* Spent: dimmed so it no longer looks tappable (a tap still toasts). */}
      <View style={status === "spent" ? styles.handSpent : null}>
        <PixelIcon
          name="poke"
          size={16}
          color={status === "sent" ? tokens.neon.yellow : tokens.text.secondary}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  adjustedLabel: { fontStyle: "italic", textDecorationLine: "underline" },
  pickedRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: tokens.space.sm,
    marginTop: tokens.space.xs,
  },
  // Rows mirror the home card's standings: rank · avatar · name/time over the
  // share text · boxed parsed score. No rules between rows.
  entry: { gap: tokens.space.xs, paddingVertical: tokens.space.xs },
  entryBox: {
    paddingVertical: 4,
    paddingHorizontal: tokens.space.xs,
    marginHorizontal: -tokens.space.xs,
    borderRadius: tokens.radius.sm,
  },
  entryLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  // Under the share text: rank slot + gap, like `entryBody`.
  noteSlot: {
    paddingLeft: 20 + tokens.space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  pressedEntry: { backgroundColor: tokens.bg.elevated },
  bubble: { flexShrink: 1, minWidth: 0 },
  indicator: { marginTop: tokens.space.sm },
  entryLineMe: { backgroundColor: tokens.accent.muted },
  entryAvatar: { borderRadius: tokens.radius.sm },
  entryIdentityPressed: { opacity: 0.6 },
  entryMain: { flex: 1, minWidth: 0, gap: tokens.space.sm },
  entryHead: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  entryHeadName: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
  },
  // Indent = rank slot + gap: the text starts flush with the avatar's left edge.
  entryBody: { minWidth: 0, gap: 2, paddingLeft: 20 + tokens.space.sm },
  entryNamePress: { flexShrink: 1, minWidth: 0 },
  entryName: { fontSize: tokens.font.size.sm, color: tokens.text.primary },
  entryAgo: { flexShrink: 0 },
  rankSlot: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
  rankText: { ...scoreType(10), color: tokens.text.muted },
  rankTextTop1: { color: tokens.neon.yellow },
  rankDot: { color: tokens.text.muted, fontSize: tokens.font.size.md },
  scoreBox: {
    flexShrink: 0,
    minWidth: 32,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: 4,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  scoreBoxText: { ...scoreType(10), lineHeight: 14, color: tokens.text.primary },
  editBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  editBtnHover: { backgroundColor: tokens.bg.elevated },
  handSpent: { opacity: 0.35 },
  // Same share-text style as the home card's rows.
  scoreText: {
    color: tokens.text.secondary,
    ...shareTextType(tokens.font.size.xs),
  },
  scoreTextMuted: {
    color: tokens.text.muted,
    fontStyle: "italic",
  },
});
