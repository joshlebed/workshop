import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { hasScoreCredit } from "@workshop/shared/games";
import { type ScoreIdentity, scoreByline } from "../lib/scoreByline";
// Presentational leaderboard section — one per game, shared between the
// Lists surface (leaderboard lists render it via `GameLeaderboardCard`) and
// the Games tab home (one section per game in My Games).
//
// Not a boxed card: each game is a compact ledger section sitting directly on
// the canvas, separated by a hairline rule. A game nobody has played collapses
// to a single header row; standings rows give a game height only when there's
// activity. While dragging, the section lifts into an elevated chip.
//
// Pure presentation: rows arrive pre-distilled (the caller runs each player's
// raw result through the `scoresSummary` distiller) and surface-specific copy
// (CTA visibility) is computed at the call site. What lives
// here is the standings rendering itself: rank marks, top-N cut with a pinned
// "you" row, the dimmed empty facepile, skeletons, and the Play affordance.
// There is no per-card paste: the home's bottom action bar is the only paste
// entry point (UX-DECISIONS entry 7); posting for a specific game lives on
// the per-game board.
//
// A hold anywhere on the card is one gesture (the Games home opens Manage
// library at that game): the cover, title, Play and standings Pressables each
// take `onLongPressBody`, and the native list's wrapper catches a hold on the
// gaps between them. A short tap on any control still runs that control's
// own action.

import type { GameScoreUnit, GameStandingsEntry } from "@workshop/shared/games";
import { formatScoreValue, STREAK_MIN_DAYS } from "@workshop/shared/games";
import { REORDER_ACTIVATION } from "@workshop/ui";
import { memo, type ReactNode, useState } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  Avatar,
  bodyType,
  homeLayout,
  PixelIcon,
  scoreType,
  shareTextType,
  Text,
  tokens,
  uiType,
} from "../../theme";
import { type PokeRowStatus, pokeHandLabel } from "../lib/nudges";
import {
  HAND,
  RECAP_INDENT,
  RECAP_PX,
  ROW_GAP,
  recapFitsBesideScore,
  recapPreviewLines,
  SCORE_PX,
} from "../lib/standingsRowLayout";
import type { SpoilerGate } from "../state/spoilers";
import { GameIcon } from "./GameIcon";
import { NoteBubble } from "./NoteBubble";
import { ReplyIndicator, replyActionLabel, showReplyIndicator } from "./ReplyIndicator";
import { CrossPostNames, PendingInvites } from "./ScoreInvites";
import { HiddenSpoiler } from "./Spoilers";

const TOP_N = 5;
const RANK_SLOT = 20;
const RANK_LINE = 15;
const AVATAR_SM = 24;
const COVER = 36;
// Under the name, a control that does not fit beside this much of it wraps.
const NAME_MIN = 48;

/** One scored player. `body` is the distilled score block; null → "Played". */
export interface StandingsRow extends ScoreIdentity {
  avatarUrl?: string | null;
  /** Standard competition rank (1, 2, 2, 4); null when no numeric score. */
  rank: number | null;
  body: string | null;
  /** The parsed numeric score, shown boxed at the row's end. Null → no box. */
  scoreValue?: number | null;
  /** How `scoreValue` is shown: a time for `seconds`, a plain number otherwise. */
  scoreUnit?: GameScoreUnit | null;
  /** The player picked this score and the game's parser reads the text differently. */
  adjusted?: boolean;
  /** "Didn't finish" / "No score": what the row says when it has no number to box. */
  outcome?: string;
  /** The player's own note on the score ("no hints"). Context only — never part of the rank. */
  note?: string | null;
  hiddenNote?: SpoilerGate;
  noteSpoiler?: boolean;
  commentCount?: number;
  /** "Fix score" — set only on the viewer's own row that nothing could read. */
  onFix?: () => void;
  invitation?: ReactNode;
  pendingInvites?: GameStandingsEntry["pendingInvites"];
  onReplies?: (id: string) => void;
  /**
   * Pokes v2: the poke hand, just left of the score box. Set only on a
   * friend's row, once the viewer has posted that game today.
   */
  poke?: {
    status: PokeRowStatus;
    onPress: () => void;
    /** A lit hand was a challenge (sent before they posted), not a poke. */
    challenged?: boolean;
  };
}

interface StandingsFace {
  userId: string;
  displayName: string | null;
  avatarUrl?: string | null;
}

export interface StandingsCardProps {
  /** Stable id for testIDs (`game-card-${cardId}` etc.). */
  cardId: string;
  title: string;
  /** The game whose icon is the cover (`GameIcon`); null = the glyph. */
  coverGameId: string | null;
  coverGlyph: string;
  /** Surface accent — tints the cover placeholder only (identity, per DESIGN.md). */
  accent: string;
  /**
   * The viewer's consecutive-day play streak for this game (0 = none). Once it
   * reaches `STREAK_MIN_DAYS` a grey "· 🔥N" follows the title.
   */
  streak?: number;
  /**
   * Players with a score for the displayed day, in server display order
   * (rank-sorted, rankless rows last) — rendered as-is.
   */
  rows: StandingsRow[];
  selfId: string | null;
  /** Scores still loading — show skeleton standings, not an empty section. */
  loading?: boolean;
  /** Dimmed facepile shown when nobody has played (may be empty). */
  emptyFaces: StandingsFace[];
  /** Show the Play arrow (caller gates on viewing today). */
  showCta: boolean;
  /** The viewer already played — the Play arrow stays, greyed out. */
  played?: boolean;
  /**
   * Tap the card → detail. Play, pokes, Fix and replies have their own actions.
   */
  onPressBody?: () => void;
  /** A hold anywhere on the card (`REORDER_ACTIVATION.longPressMs`). */
  onLongPressBody?: () => void;
  /** Open the game externally + arm the paste-on-return prompt. */
  onPlay: () => void;
  /**
   * Pokes v2: once the viewer has posted today, the poke button takes Play's
   * place and opens the challenge menu. Unset = Play, as before.
   */
  onPoke?: () => void;
}

export const StandingsCard = memo(function StandingsCard({
  cardId,
  title,
  coverGameId,
  coverGlyph,
  accent,
  streak,
  rows,
  selfId,
  loading,
  emptyFaces,
  showCta,
  played,
  onPressBody,
  onLongPressBody,
  onPlay,
  onPoke,
}: StandingsCardProps) {
  const scored = rows;
  const playedCount = scored.length;
  const showStreak = (streak ?? 0) >= STREAK_MIN_DAYS;

  const myRow = selfId ? scored.find((r) => hasScoreCredit(r, selfId)) : undefined;

  // Top N by server rank, plus a pinned "you" row when the viewer played but
  // ranks outside the cut — the common leaderboard courtesy of always showing
  // people their own standing.
  // Keep invites below the cut actionable in rank order, without moving
  // them ahead of higher scores or counting them again in "+N more".
  const topRows = scored.filter((row, index) => index < TOP_N || row.invitation);
  const selfInTop = selfId ? topRows.some((r) => hasScoreCredit(r, selfId)) : false;
  const pinnedSelf = !selfInTop && myRow ? myRow : undefined;
  const overflow = scored.length - topRows.length - (pinnedSelf ? 1 : 0);

  const ctaVisible = showCta && !loading;
  const emptyShown = !loading && playedCount === 0;
  // Rows with a poke hand get a little more height, so each hand's 44pt
  // target never reaches into the next row's.
  const hands = rows.some((r) => r.poke && r.poke.status !== "hidden");

  // One layout for the whole card, so its rows line up: see `standingsRowLayout`.
  // The first draw goes by the window; a card beside the sidebar then measures.
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const rowWidth = measuredWidth ?? windowWidth - homeLayout.horizontalInset * 2;
  const stacked = [...topRows, ...(pinnedSelf ? [pinnedSelf] : [])].some(
    (row) =>
      !recapFitsBesideScore(
        { recap: row.body ?? "Played", score: boxedScore(row), hand: hands, fix: !!row.onFix },
        rowWidth,
        fontScale,
      ),
  );

  // The card itself is the tap target for detail (and the native drag
  // handle). It carries no accessibilityRole so RN-Web renders a <div>, not a
  // <button> — the Play / Fix controls inside are real
  // buttons and nested buttons are invalid DOM. The title row is the named,
  // focusable "open leaderboard" control for assistive tech. On iOS a
  // Pressable is one accessibility element that swallows its children, so
  // the card opts out there: VoiceOver reaches the title, Play / the poke
  // button, each row and each poke hand on its own.
  return (
    <Pressable
      accessible={Platform.OS === "web" ? undefined : false}
      onPress={onPressBody}
      onLongPress={onLongPressBody}
      delayLongPress={REORDER_ACTIVATION.longPressMs}
      style={({ pressed, hovered }) => [styles.card, (pressed || hovered) && styles.cardHover]}
      testID={`game-card-${cardId}`}
    >
      <View style={styles.header}>
        <View style={styles.cover} testID={`game-card-cover-${cardId}`}>
          <GameIcon
            gameId={coverGameId}
            style={styles.coverImage}
            fallback={
              <View
                style={[
                  styles.coverImage,
                  styles.coverPlaceholder,
                  { backgroundColor: `${accent}1F` },
                ]}
              >
                <Text style={styles.coverGlyph}>{coverGlyph}</Text>
              </View>
            }
          />
        </View>

        <View style={styles.headerText}>
          <View style={styles.titleRow}>
            <View
              // Native: its own element now that the card is not one (a
              // VoiceOver double-tap lands on it and opens the leaderboard
              // through the card). Web keeps today's markup.
              accessible={Platform.OS === "web" ? undefined : true}
              accessibilityRole="button"
              accessibilityLabel={`Open ${title} board`}
              testID={`game-card-body-${cardId}`}
              style={styles.titlePress}
            >
              <Text variant="game" numberOfLines={1}>
                {title}
              </Text>
            </View>
            {showStreak ? (
              <View
                accessibilityLabel={`${streak} day streak`}
                testID={`game-card-streak-${cardId}`}
                style={styles.streak}
              >
                <Text style={styles.streakDot}>·</Text>
                <Text style={styles.streakFlame}>🔥</Text>
                <Text style={styles.streakCount}>{streak}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {ctaVisible && onPoke ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Poke or challenge friends in ${title}`}
            onPress={onPoke}
            hitSlop={8}
            testID={`game-card-poke-${cardId}`}
            style={({ pressed, hovered }) => [
              styles.playBtn,
              (pressed || hovered) && styles.playBtnHover,
            ]}
          >
            {/* Grey and 24, like the header's icons: it is not Play. */}
            <PixelIcon name="poke" size={24} color={tokens.text.secondary} />
          </Pressable>
        ) : ctaVisible ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={played ? `Play ${title} again` : `Play ${title}`}
            onPress={onPlay}
            hitSlop={8}
            testID={`game-card-play-${cardId}`}
            style={({ pressed, hovered }) => [
              styles.playBtn,
              (pressed || hovered) && styles.playBtnHover,
            ]}
          >
            <PixelIcon
              name="play"
              size={32}
              color={played ? tokens.text.muted : tokens.neon.pink}
            />
          </Pressable>
        ) : null}
      </View>

      {/* Standings — only when there's something to show; an empty game
          stays one header row tall. The card opens detail outside the row controls. */}
      {loading ? (
        <SkeletonRows />
      ) : emptyShown ? (
        emptyFaces.length > 0 ? (
          <EmptyFacepile faces={emptyFaces} />
        ) : null
      ) : (
        <View
          style={styles.standings}
          onLayout={(e) => setMeasuredWidth(e.nativeEvent.layout.width)}
        >
          {topRows.map((row) => (
            <PlayerRow
              key={row.userId}
              row={row}
              isMe={row.userId === selfId}
              credited={hasScoreCredit(row, selfId)}
              roomy={hands}
              stacked={stacked}
              onLongPressBody={onLongPressBody}
            />
          ))}
          {pinnedSelf ? (
            <>
              <View style={styles.pinnedDivider} />
              <PlayerRow
                row={pinnedSelf}
                credited
                isMe={pinnedSelf.userId === selfId}
                roomy={hands}
                stacked={stacked}
                onLongPressBody={onLongPressBody}
              />
            </>
          ) : null}
          {overflow > 0 ? (
            <Text variant="caption" tone="muted" style={styles.moreLine}>
              +{overflow} more
            </Text>
          ) : null}
        </View>
      )}
    </Pressable>
  );
});

/** The number in the row's box, as shown. Null → no box. */
function boxedScore(row: StandingsRow): string | null {
  return row.scoreValue != null && Number.isFinite(row.scoreValue)
    ? formatScoreValue(row.scoreValue, row.scoreUnit)
    : null;
}

interface PlayerRowProps {
  row: StandingsRow;
  isMe: boolean;
  credited: boolean;
  /** The card shows poke hands: rows are spaced for their tap targets. */
  roomy?: boolean;
  /** The recap goes under the row, and the name takes its place beside the avatar. */
  stacked: boolean;
  onLongPressBody?: () => void;
}

function PlayerRow({ row, isMe, credited, roomy, stacked, onLongPressBody }: PlayerRowProps) {
  const { fontScale } = useWindowDimensions();
  const players = scoreByline(row);
  const primary = players[0];
  const name = primary.displayName ?? "Someone";
  const replies =
    row.onReplies && showReplyIndicator(row.commentCount, row.note, isMe)
      ? row.onReplies
      : undefined;
  const score = boxedScore(row);
  const recap = row.body ?? "Played";
  const status = [row.outcome, row.adjusted ? "adjusted" : null].filter(Boolean).join(" · ");
  const recapBlock = (
    <View
      style={stacked ? styles.recapBelow : styles.recapBeside}
      accessibilityLabel={`${name}${isMe ? " (you)" : ""}: ${recap}${
        row.note && !row.hiddenNote ? `. Note: ${row.note}` : ""
      }`}
    >
      <Text
        style={[styles.scoreBody, row.body ? null : styles.scoreBodyMuted]}
        // The whole result is on the board, one tap away.
        numberOfLines={recapPreviewLines(recap)}
        testID={`game-card-score-${row.userId}`}
      >
        {recap}
      </Text>
      {status ? (
        <Text style={styles.status} testID={`game-card-status-${row.userId}`}>
          {status}
        </Text>
      ) : null}
    </View>
  );
  // A short recap sits inline next to the avatar and the name is dropped, so
  // each player is one line, not two. Identity rides on the avatar circle; the
  // full name stays in the accessibility label so screen readers still
  // announce who's who.
  return (
    <View
      style={[styles.playerRowBox, roomy && styles.playerRowRoomy, credited && styles.playerRowMe]}
      testID={`game-card-row-${row.userId}`}
    >
      <View style={[styles.playerRow, stacked && styles.playerRowWraps]}>
        <View
          style={[
            styles.playerLine,
            stacked && { flexGrow: 1, flexBasis: RECAP_INDENT + NAME_MIN * fontScale },
          ]}
        >
          <RankMark rank={row.rank} />
          <Avatar
            name={primary.displayName}
            imageUrl={row.avatarUrl ?? userAvatarImageUrl(primary.userId, primary.avatarVersion)}
            size="sm"
            testID={`game-card-avatar-${row.userId}`}
          />
          {!stacked ? (
            recapBlock
          ) : row.playedWith ? (
            <CrossPostNames players={players} />
          ) : (
            <Text variant="label" numberOfLines={1} style={styles.name}>
              {name}
            </Text>
          )}
        </View>
        <View style={styles.controls}>
          {row.onFix ? (
            <Pressable
              accessibilityRole="button"
              onPress={row.onFix}
              hitSlop={8}
              style={styles.fixLink}
              testID={`game-card-fix-${row.userId}`}
            >
              <Text style={styles.fixLinkText}>Fix score</Text>
            </Pressable>
          ) : null}
          {row.poke && row.poke.status !== "hidden" ? (
            <PokeHand name={name} poke={row.poke} testID={`game-card-poke-${row.userId}`} />
          ) : roomy ? (
            // My own row has no hand: hold its place so every row reads the same.
            <View style={styles.pokeHand} />
          ) : null}
          {score ? (
            <View style={styles.scoreBox} testID={`game-card-value-${row.userId}`}>
              {/* Never broken across lines: at the largest text sizes it shrinks. */}
              <Text style={styles.scoreBoxText} numberOfLines={1} adjustsFontSizeToFit>
                {score}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {stacked ? recapBlock : null}
      {row.pendingInvites && (
        <View style={styles.crossPost}>
          <PendingInvites people={row.pendingInvites} />
        </View>
      )}
      {row.playedWith && !stacked && (
        <View style={styles.crossPost}>
          <CrossPostNames players={players} />
        </View>
      )}
      {/* Under the share text, one line; the board shows it whole. */}
      {row.note || replies ? (
        <View style={styles.noteSlot}>
          {row.hiddenNote ? (
            <HiddenSpoiler gate={row.hiddenNote} />
          ) : row.note ? (
            <View style={styles.bubble}>
              <NoteBubble
                note={row.note}
                tagged={isMe && row.noteSpoiler}
                compact
                testID={`game-card-note-${row.userId}`}
              />
            </View>
          ) : null}
          {replies ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={replyActionLabel(name, isMe, row.commentCount ?? 0)}
              onPress={() => replies(row.userId)}
              onLongPress={onLongPressBody}
              delayLongPress={REORDER_ACTIVATION.longPressMs}
              hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
              style={({ pressed }) => [styles.replyTarget, pressed && styles.playBtnHover]}
            >
              <ReplyIndicator
                count={row.commentCount ?? 0}
                testID={`game-card-replies-${row.userId}`}
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {row.invitation && <View style={styles.crossPost}>{row.invitation}</View>}
    </View>
  );
}

/**
 * Pokes v2 row hand, left of the score box: the 16 glyph (smaller than the
 * card's other icons) in a 28pt box with an 8pt slop, so the target is 44pt. Its own Pressable, so a
 * tap never reaches the card (detail) or its long-press (drag).
 */
function PokeHand({
  name,
  poke,
  testID,
}: {
  name: string;
  poke: NonNullable<StandingsRow["poke"]>;
  testID: string;
}) {
  const sent = poke.status === "sent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pokeHandLabel(name, poke.status, !!poke.challenged)}
      aria-disabled={sent}
      accessibilityState={{ disabled: sent }}
      // Never `disabled`: a disabled Pressable lets the tap through to the
      // card, which would open the detail. A sent hand just swallows it.
      onPress={sent ? undefined : poke.onPress}
      hitSlop={8}
      testID={testID}
      style={({ pressed, hovered }) => [
        styles.pokeHand,
        !sent && poke.status !== "spent" && (pressed || hovered) && styles.pokeHandHover,
      ]}
    >
      {/* Spent: dimmed so it no longer looks tappable (a tap still toasts). */}
      <View style={poke.status === "spent" ? styles.pokeHandSpent : null}>
        <PixelIcon
          name="poke"
          size={16}
          color={sent ? tokens.neon.yellow : tokens.text.secondary}
        />
      </View>
    </Pressable>
  );
}

function RankMark({ rank }: { rank: number | null }) {
  return (
    <View style={styles.rankSlot}>
      {rank == null ? (
        <Text style={styles.rankDot}>·</Text>
      ) : (
        // The slot is fixed, so large text stops growing where it would be cut.
        <Text
          style={rank === 1 ? styles.rankFirstText : styles.rankText}
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={RANK_SLOT / RANK_LINE}
        >
          {rank}
        </Text>
      )}
    </View>
  );
}

// Lists surface: the member roster, dimmed, so "nobody played" still shows
// who could. The Games home passes no faces and the section stays one row.
function EmptyFacepile({ faces }: { faces: StandingsFace[] }) {
  const shown = faces.slice(0, 5);
  return (
    <View style={styles.facepile}>
      {shown.map((m, i) => (
        <View key={m.userId} style={[styles.faceWrap, i > 0 && styles.faceOverlap]}>
          <Avatar name={m.displayName} imageUrl={m.avatarUrl} size="sm" />
        </View>
      ))}
    </View>
  );
}

function SkeletonRows() {
  return (
    <View style={styles.skeletonWrap} accessibilityElementsHidden importantForAccessibility="no">
      {[0, 1].map((i) => (
        <View key={i} style={styles.skeletonRow}>
          <View style={styles.skeletonDot} />
          <View style={[styles.skeletonBar, { width: i === 0 ? "44%" : "32%" }]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Tight against the left edge: eats the card's horizontal padding and most
  // of the header gap so the cover stays where it was.
  // A ledger section, not a box: hairline rule below, breathing room inside.
  // The slight horizontal bleed gives hover/drag backgrounds room without
  // shifting content off the column grid.
  card: {
    paddingVertical: tokens.space.md,
    paddingHorizontal: tokens.space.sm,
    marginHorizontal: -tokens.space.sm,
    gap: tokens.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  cardHover: { backgroundColor: tokens.bg.surface },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
  },
  cover: { borderRadius: tokens.radius.sm },
  coverImage: {
    width: COVER,
    height: COVER,
    borderRadius: tokens.radius.sm,
  },
  coverPlaceholder: { alignItems: "center", justifyContent: "center" },
  coverGlyph: { fontSize: 18 },
  headerText: { flex: 1, minWidth: 0 },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
  },
  titlePress: {
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "100%",
    paddingHorizontal: tokens.space.xs,
    marginHorizontal: -tokens.space.xs,
    borderRadius: tokens.radius.sm,
  },
  // Streak: "· 🔥7" inline after the title, grey, no box.
  streak: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  // Emoji/glyph styles pin an explicit lineHeight ≥ fontSize — iOS clips a
  // glyph to the inherited (22px body) line box otherwise (see app CLAUDE.md).
  streakDot: { ...scoreType(10), lineHeight: 16, color: tokens.text.muted, marginRight: 4 },
  streakFlame: { fontSize: 12, lineHeight: 16 },
  // Streak counts are score numerals (pixel face).
  streakCount: {
    ...scoreType(10),
    lineHeight: 16,
    color: tokens.text.secondary,
  },
  // Play is a tap target → pink: neon bezel + neon label on transparent.
  // Bare pink hollow triangle — no box, no label.
  playBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  playBtnHover: { opacity: 0.7 },
  standings: { gap: tokens.space.sm },
  playerRowBox: {
    paddingVertical: 4,
    paddingHorizontal: tokens.space.xs,
    marginHorizontal: -tokens.space.xs,
    borderRadius: tokens.radius.sm,
  },
  playerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: ROW_GAP,
  },
  playerRowWraps: { flexWrap: "wrap", rowGap: tokens.space.xs },
  controls: {
    flexShrink: 1,
    maxWidth: "100%",
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: ROW_GAP,
  },
  crossPost: { paddingLeft: RECAP_INDENT, marginTop: tokens.space.xs },
  noteSlot: {
    paddingLeft: RECAP_INDENT,
    paddingRight: tokens.space.xs,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  bubble: { minWidth: 0, flexShrink: 1 },
  replyTarget: { marginTop: 5, minWidth: 32, minHeight: 20, justifyContent: "center" },
  playerLine: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  recapBeside: { flex: 1, minWidth: 0 },
  recapBelow: { paddingLeft: RECAP_INDENT, paddingRight: tokens.space.xs, marginTop: 2 },
  name: { flexShrink: 1, minWidth: 0 },
  // The parsed score rides at the row's end, boxed so the number reads at a glance.
  scoreBox: {
    flexShrink: 1,
    minWidth: 32,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: 4,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  scoreBoxText: {
    ...scoreType(SCORE_PX),
    lineHeight: 14,
    color: tokens.text.primary,
  },
  status: {
    ...bodyType(),
    fontSize: tokens.font.size.xs,
    lineHeight: 16,
    color: tokens.text.muted,
    fontStyle: "italic",
  },
  fixLink: { flexShrink: 0, paddingHorizontal: tokens.space.xs },
  fixLinkText: {
    ...uiType(11),
    color: tokens.neon.pinkTint,
    textDecorationLine: "underline",
  },
  playerRowMe: { backgroundColor: tokens.accent.muted },
  // 34pt rows + the 8pt gap would put two hands' 44pt targets 2pt into each
  // other; 36pt rows make the pitch 44.
  playerRowRoomy: { paddingVertical: 5 },
  pokeHand: {
    width: HAND,
    height: HAND,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  pokeHandHover: { backgroundColor: tokens.bg.elevated },
  pokeHandSpent: { opacity: 0.35 },
  rankSlot: {
    width: RANK_SLOT,
    height: RANK_SLOT,
    alignItems: "center",
    justifyContent: "center",
  },
  // Rank numbers are score numerals (pixel face).
  rankText: {
    ...scoreType(10),
    lineHeight: RANK_LINE,
    color: tokens.text.muted,
  },
  rankDot: { color: tokens.text.muted, fontSize: tokens.font.size.md },
  // Rank 1 is the spotlight: neon yellow numeral, no box (matches GameBoard).
  rankFirstText: {
    ...scoreType(10),
    lineHeight: RANK_LINE,
    color: tokens.neon.yellow,
  },
  scoreBody: {
    color: tokens.text.secondary,
    ...shareTextType(RECAP_PX),
  },
  scoreBodyMuted: { color: tokens.text.muted, fontStyle: "italic" },
  pinnedDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: tokens.border.default,
    marginVertical: tokens.space.xs,
    marginLeft: RECAP_INDENT,
  },
  moreLine: {
    paddingLeft: RECAP_INDENT,
    paddingTop: 2,
  },
  facepile: { flexDirection: "row", paddingLeft: COVER + tokens.space.md },
  faceWrap: {
    borderWidth: 2,
    borderColor: tokens.bg.canvas,
    borderRadius: tokens.radius.sm,
    opacity: 0.45,
  },
  faceOverlap: { marginLeft: -10 },
  skeletonWrap: { gap: tokens.space.sm },
  skeletonRow: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  skeletonDot: {
    width: AVATAR_SM,
    height: AVATAR_SM,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.elevated,
  },
  skeletonBar: {
    height: 10,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.elevated,
  },
});
