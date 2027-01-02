import type { MyGame } from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, AppState, Keyboard, StyleSheet, View } from "react-native";
import { NoteField } from "../games/components/NoteField";
import { useDraftInvites } from "../games/components/ScoreInvites";
import { useScoreWrite } from "../games/hooks/useScoreWrite";
import { localDateKey } from "../games/lib/gameDate";
import { getPendingPlay, setPendingPlay } from "../games/lib/pendingPlay";
import { draftScoreNote, scoreNoteFits } from "../games/lib/scoreNotes";
import { useGameRecognizers } from "../games/lib/useGameRecognizers";
import { Button, IconButton, PixelIcon, Sheet, Text, tokens, useToast } from "../theme";
import { canRead, type Suggestion, suggestionFor } from "./model";
import { checkCopy, clipboard, getSetting, remember, seen } from "./preferences";

type Props = {
  owner: string;
  today: string;
  games: MyGame[];
  bottom: number;
  boardId?: string;
  fallback?: () => void;
  refresh: () => Promise<{ data?: { games: MyGame[] }; isError: boolean }>;
};

type Offer = Suggestion & { revision: number };

export function ScoreSuggestion(props: Props) {
  const focused = useIsFocused();
  return focused ? <ActiveSuggestion {...props} /> : null;
}

function ActiveSuggestion(props: Props) {
  const { owner, today, games, boardId, bottom } = props;
  const ids = useMemo(() => new Set(games.map((g) => g.gameId)), [games]);
  const recognizers = useGameRecognizers(ids);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [review, setReview] = useState(false);
  const [note, setNote] = useState("");
  const [noteSpoiler, setNoteSpoiler] = useState(false);
  const [posting, setPosting] = useState(false);
  const submit = useScoreWrite();
  const { showToast } = useToast();
  const latest = useRef({ ...props, recognizers });
  latest.current = { ...props, recognizers };
  const active = useRef(false);
  const gameId = offer?.game.id;
  const available = games.some((g) => g.gameId === gameId && !g.standings.viewerHasPlayed);
  const ready = !!recognizers;
  // A real foreground transition starts one attempt. An iOS paste alert also
  // emits inactive → active, which must never start another read.
  useEffect(() => {
    active.current = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    let background = AppState.currentState === "background";
    function cancel() {
      ++generation;
      clearTimeout(timer);
      setOffer(null);
      setReview(false);
      setNote("");
      setNoteSpoiler(false);
      setPosting(false);
    }
    function schedule() {
      cancel();
      const run = generation;
      const current = () =>
        run === generation && getSetting() === owner && localDateKey() === today;
      async function attempt() {
        if (!current() || AppState.currentState !== "active") return;
        const p = latest.current;
        const pending = boardId ? null : getPendingPlay();
        const wanted = boardId ?? (pending?.periodKey === today ? pending.itemId : null);
        const fallback = () => {
          if (run === generation && pending) p.fallback?.();
        };
        const candidates = p.recognizers;
        if (
          !ready ||
          !candidates ||
          Keyboard.isVisible() ||
          !candidates.some(
            (r) =>
              canRead(r) &&
              (!wanted || r.id === wanted) &&
              p.games.some((g) => g.gameId === r.id && !g.standings.viewerHasPlayed),
          )
        )
          return fallback();
        const copy = await checkCopy(owner);
        if (!copy?.text || copy.revision === undefined || !current()) return fallback();
        const result = await suggestionFor(copy.text, candidates, today);
        if (!current()) return;
        if (
          !result ||
          seen(result.key) ||
          (wanted && wanted !== result.game.id) ||
          !p.games.some((g) => g.gameId === result.game.id && !g.standings.viewerHasPlayed)
        )
          return fallback();
        // Only a normal standings GET. The candidate never goes to server preview.
        const fresh = await p.refresh();
        if (!current()) return;
        const target = fresh.data?.games.find((g) => g.gameId === result.game.id);
        if (fresh.isError || !target) return fallback();
        if (pending) setPendingPlay(null);
        if (
          target.standings.viewerHasPlayed ||
          (await clipboard?.revision()) !== copy.revision ||
          !current()
        )
          return;
        setOffer({ ...result, revision: copy.revision });
        AccessibilityInfo.announceForAccessibility(
          `Copied ${target.game.title} result. Review before posting.`,
        );
      }
      // Give share redirects and deep links priority over the ordinary home.
      timer = setTimeout(() => {
        void attempt().catch(() => {
          if (current()) latest.current.fallback?.();
        });
      }, 300);
    }
    if (!background) schedule();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        background = true;
        cancel();
      }
      if (state === "active" && background) {
        background = false;
        schedule();
      }
    });
    return () => {
      active.current = false;
      ++generation;
      clearTimeout(timer);
      sub.remove();
    };
  }, [owner, today, boardId, ready]);

  const invites = useDraftInvites(
    offer && review && available
      ? {
          gameId: offer.game.id,
          title: offer.game.title,
          periodKey: today,
        }
      : null,
  );
  if (!offer || !available) return null;
  const { game, raw, read, detail, canPostDirectly, key, revision } = offer;
  const { title, id } = game;
  const value = read?.kind === "score" ? formatScoreValue(read.value, read.unit) : null;
  function dismiss() {
    remember(key);
    setReview(false);
    setOffer(null);
    setNote("");
    setNoteSpoiler(false);
  }
  async function post() {
    if (posting || !scoreNoteFits(note)) return;
    setPosting(true);
    // Review displays the exact snapshot and note the player is approving.
    // A keyboard can change pasteboard metadata even if the text stays the same.
    const needsReview = !review && (await clipboard?.revision().catch(() => null)) !== revision;
    if (!active.current || getSetting() !== owner) return;
    setPosting(false);
    if (AppState.currentState === "background") return;
    if (localDateKey() !== today) {
      setOffer(null);
      setReview(false);
      showToast({ message: "The day changed. Paste your result to choose a day." });
      return;
    }
    if (needsReview) {
      setReview(true);
      return;
    }
    const game = latest.current.games.find((g) => g.gameId === id);
    if (!game || game.standings.viewerHasPlayed) return;
    if (
      submit({
        kind: "post",
        gameId: id,
        title,
        periodKey: today,
        scoreRaw: raw,
        inviteeIds: invites.inviteeIds,
        entrySource: "paste",
        basis: { updatedAt: null },
        note: draftScoreNote(note),
        noteSpoiler,
      })
    )
      dismiss();
  }
  return (
    <View style={[styles.wrap, { marginBottom: bottom }]} testID="score-suggestion">
      <View style={styles.line}>
        <PixelIcon name="copy" size={24} color={tokens.neon.pink} />
        <View style={styles.flex}>
          <Text variant="overline" tone="secondary">
            From clipboard
          </Text>
          <Text variant="heading">Post your {title} score?</Text>
        </View>
        <IconButton accessibilityLabel="Dismiss copied score" onPress={dismiss}>
          <PixelIcon name="close" size={16} />
        </IconButton>
      </View>
      <View style={styles.line}>
        {value !== null ? (
          <Text variant="score">
            {value}
            {game.normalizedUrl === "fermi.gg" ? "×" : ""}
          </Text>
        ) : (
          <Text variant="label" numberOfLines={2} style={styles.flex}>
            {read?.kind === "no_result" ? "No score" : raw.split("\n")[0]}
          </Text>
        )}
        {detail && read ? (
          <Text tone="secondary" variant="label">
            {detail}
          </Text>
        ) : null}
      </View>
      {canPostDirectly ? (
        <Text tone="secondary" variant="label">
          Posts today’s result to your friends.
        </Text>
      ) : null}
      <View style={styles.line}>
        <Button
          style={styles.flex}
          label={canPostDirectly ? "Review" : "Review score"}
          variant={canPostDirectly ? "secondary" : "primary"}
          onPress={() => setReview(true)}
        />
        {canPostDirectly ? (
          <Button label="Post score" style={styles.flex} onPress={post} loading={posting} />
        ) : null}
      </View>
      <Sheet visible={review} onRequestClose={() => setReview(false)} testID="review-suggestion">
        <View style={styles.line}>
          <Text variant="title" style={styles.flex}>
            {title}
          </Text>
          <IconButton accessibilityLabel="Close review" onPress={() => setReview(false)}>
            <PixelIcon name="close" size={16} />
          </IconButton>
        </View>
        <Text tone="secondary">
          {canPostDirectly ? "Today’s result" : "Is this today’s result?"}
        </Text>
        <View style={styles.raw}>
          <Text>{raw}</Text>
        </View>
        <NoteField
          value={note}
          onChange={setNote}
          spoiler={noteSpoiler}
          onSpoiler={setNoteSpoiler}
        />
        <Text variant="label" tone="secondary">
          Posting uploads this result and shows it to your friends on HighScore.
        </Text>
        {invites.control}
        <Button
          label={invites.inviteeIds ? "Post & invite" : "Post for today"}
          onPress={post}
          loading={posting}
          disabled={!scoreNoteFits(note)}
        />
        <Button label="Dismiss result" variant="ghost" onPress={dismiss} />
      </Sheet>
    </View>
  );
}
const styles = StyleSheet.create({
  wrap: {
    alignSelf: "center",
    width: "94%",
    maxWidth: 510,
    padding: 14,
    gap: 12,
    backgroundColor: tokens.bg.elevated,
    borderRadius: tokens.radius.md,
    borderWidth: 2,
    borderColor: tokens.border.default,
    borderTopColor: tokens.neon.pink,
  },
  flex: { flex: 1 },
  line: { flexDirection: "row", alignItems: "center", gap: 12 },
  raw: { backgroundColor: tokens.bg.surface, padding: 16, borderRadius: tokens.radius.md },
});
