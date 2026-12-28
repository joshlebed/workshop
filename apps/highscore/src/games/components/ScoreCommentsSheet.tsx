import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { queryKeys } from "@workshop/api-client/queryKeys";
import {
  formatScoreValue,
  type Game,
  type GameStandingsEntry,
  hasScoreCredit,
  normalizeScoreNote,
} from "@workshop/shared/games";
import { SCORE_COMMENT_LIMIT, type ScoreCommentsPage } from "@workshop/shared/scoreComments";
import { confirm, formatRelative } from "@workshop/ui";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useAnimatedRef } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ReportTarget } from "../../moderation/ReportSheet";
import { Avatar, bodyType, Checkbox, PixelIcon, Sheet, scoreType, Text, tokens } from "../../theme";
import { commentApi } from "../api/scoreComments";
import { type ScoreIdentity, scoreByline } from "../lib/scoreByline";
import type { SpoilerGate } from "../state/spoilers";
import { NoteBubble } from "./NoteBubble";
import { HiddenSpoiler, SpoilerTag } from "./Spoilers";

interface Props {
  gate: SpoilerGate | undefined;
  viewerId: string;
  token: string;
  game: Pick<Game, "id" | "title" | "scoreUnit"> | undefined;
  periodKey: string;
  day: string;
  entry: ThreadOwner | undefined;
  onClose: () => void;
  onProfile: (id: string) => void;
  onReport: (target: ReportTarget) => void;
}

interface Draft {
  spoiler: boolean;
  body: string;
  requestId: string;
}
// Let the browser grow and shrink a textarea without measuring its own padded height.
const webField = { minHeight: 44, maxHeight: 110, fieldSizing: "content" } as const;

const ListGesture =
  Platform.OS === "web"
    ? ({ children }: { children: React.ReactNode }) => children
    : GestureDetector;

export function ScoreCommentsSheet(props: Props) {
  const { entry, game, onClose } = props;
  const insets = useSafeAreaInsets();
  const listRef = useAnimatedRef<ScrollViewInstance>();
  const [listGesture] = useState(() => Gesture.Native());
  // The host is keyed by viewer and day. On Home it serves every game,
  // so drafts must distinguish two results from the same friend.
  const [drafts] = useState(() => new Map<string, Draft>());
  const [closingTarget, setClosingTarget] = useState<{
    game: NonNullable<Props["game"]>;
    entry: ThreadOwner;
    gate: Props["gate"];
  }>();
  useEffect(() => {
    if (entry && game) setClosingTarget({ entry, game, gate: props.gate });
  }, [entry, game, props.gate]);
  const target = entry && game ? { entry, game, gate: props.gate } : closingTarget;
  const afterClose = useRef<(() => void) | undefined>(undefined);
  function dismiss(next?: () => void) {
    Keyboard.dismiss();
    afterClose.current = next;
    onClose();
  }
  return (
    <Sheet
      visible={!!entry && !!game}
      onRequestClose={() => dismiss()}
      onClosed={() => {
        setClosingTarget(undefined);
        afterClose.current?.();
        afterClose.current = undefined;
      }}
      testID="score-replies"
      swipeToDismiss={{ listRef, listGesture }}
      contentStyle={styles.sheet}
      topInset={insets.top}
    >
      {target ? (
        <Thread
          {...props}
          key={`${target.game.id}:${target.entry.userId}`}
          game={target.game}
          gate={target.gate}
          entry={target.entry}
          listRef={listRef}
          listGesture={listGesture}
          dismiss={dismiss}
          drafts={drafts}
        />
      ) : null}
    </Sheet>
  );
}

function Thread({
  gate,
  viewerId,
  token,
  game,
  periodKey,
  day,
  entry,
  onProfile,
  onReport,
  listRef,
  listGesture,
  dismiss,
  drafts,
}: Props & {
  entry: ThreadOwner;
  game: NonNullable<Props["game"]>;
  listRef: ReturnType<typeof useAnimatedRef<ScrollViewInstance>>;
  listGesture: ReturnType<typeof Gesture.Native>;
  dismiss: (next?: () => void) => void;
  drafts: Map<string, Draft>;
}) {
  const owner = entry.userId;
  const draftKey = `${game.id}:${owner}`;
  const mine = viewerId === owner;
  const players = scoreByline(entry);
  const primary = players[0];
  const name = primary.displayName || "Someone";
  const team = entry.playedWith?.length
    ? players.map((p) => p.displayName || "Someone").join(" & ")
    : null;
  const { height } = useWindowDimensions();
  const client = useQueryClient();
  const key = queryKeys.games.comments(viewerId, game.id, periodKey, owner);
  const api = commentApi(game.id, periodKey, owner, token);
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => api.read(pageParam),
    initialPageParam: null as ScoreCommentsPage["older"],
    getNextPageParam: (page) => page.older,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const replies =
    query.data?.pages
      .slice()
      .reverse()
      .flatMap((p) => p.comments) ?? [];
  const [atTop, setAtTop] = useState(true);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => drafts.get(draftKey));
  const [menu, setMenu] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const text = draft?.body ?? "";
  function updateDraft(body: string, spoiler: boolean) {
    const next = {
      body,
      spoiler,
      requestId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    };
    drafts.set(draftKey, next);
    setDraft(next);
    setProblem(null);
  }
  const length = Array.from(normalizeScoreNote(text)).length;
  const scrollToLatest = useRef(true);
  const nearEnd = useRef(true);
  const previousHeight = useRef(0);
  const prepend = useRef(false);
  function refresh() {
    void client.invalidateQueries({ queryKey: queryKeys.games.leaderboard(game.id, periodKey) });
    void client.invalidateQueries({ queryKey: queryKeys.games.mine(periodKey) });
    return client.invalidateQueries({ queryKey: key });
  }
  const send = useMutation({
    mutationFn: (draft: Draft) => api.send({ ...draft, shared: !!team }),
    onSuccess: (_, sent) => {
      if (drafts.get(draftKey) === sent) {
        drafts.delete(draftKey);
        setDraft(undefined);
      }
      scrollToLatest.current = true;
      return refresh();
    },
    onError: (e) => setProblem(errorMessage(e, "Couldn’t send your reply. Try again.")),
  });
  const remove = useMutation({
    mutationFn: api.remove,
    onSuccess: refresh,
    onError: (e) => setProblem(errorMessage(e, "Couldn’t delete your reply. Try again.")),
  });
  const canSend =
    !!draft &&
    length > 0 &&
    length <= SCORE_COMMENT_LIMIT &&
    !send.isPending &&
    !!query.data &&
    (!query.isError || query.isFetchNextPageError);
  const prompt = mine || team ? "Write a reply" : `Reply to ${name}`;
  const total = query.data?.pages[0]?.total ?? entry.commentCount;
  // A friend may have replied since the board loaded. Reconcile the count
  // once per fresh read, without treating every pagination request as a write.
  useEffect(() => {
    if (total !== entry.commentCount && !query.isFetching) {
      void client.invalidateQueries({ queryKey: queryKeys.games.leaderboard(game.id, periodKey) });
      void client.invalidateQueries({ queryKey: queryKeys.games.mine(periodKey) });
    }
  }, [client, entry.commentCount, game.id, periodKey, query.isFetching, total]);
  return (
    <>
      <View style={styles.header}>
        <Avatar
          name={primary.displayName}
          imageUrl={userAvatarImageUrl(primary.userId, primary.avatarVersion)}
          size="md"
        />
        <View style={styles.grow}>
          <Text variant="heading" accessibilityRole="header" numberOfLines={1}>
            {team ?? (mine ? "Your score" : `${name}’s score`)}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {game.title} · {day}
            {total ? ` · ${total} ${total === 1 ? "reply" : "replies"}` : ""}
          </Text>
        </View>
        {entry.scoreValue != null ? (
          <View style={styles.scoreBox}>
            <Text style={styles.score}>{formatScoreValue(entry.scoreValue, game.scoreUnit)}</Text>
          </View>
        ) : (
          <Text variant="label" tone="secondary">
            Played
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close replies"
          onPress={() => dismiss()}
          style={styles.close}
        >
          <PixelIcon name="close" size={16} color={tokens.text.secondary} />
        </Pressable>
      </View>
      <ListGesture gesture={listGesture}>
        <ScrollView
          ref={listRef}
          bounces={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onScroll={({ nativeEvent: { contentOffset, layoutMeasurement, contentSize } }) => {
            if (Platform.OS === "web") setAtTop(contentOffset.y <= 0);
            nearEnd.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 20;
          }}
          onLayout={() => {
            // Keep the newest message above the keyboard as the field grows.
            if (nearEnd.current && replies.length)
              listRef.current?.scrollToEnd({ animated: false });
          }}
          scrollEventThrottle={16}
          style={[
            styles.list,
            { maxHeight: height * 0.55 },
            Platform.OS === "web" ? { touchAction: atTop ? "pan-down" : "pan-y" } : null,
          ]}
          onContentSizeChange={(_, size) => {
            const added = size - previousHeight.current;
            previousHeight.current = size;
            if (prepend.current && added > 0) {
              prepend.current = false;
              listRef.current?.scrollTo({ y: added, animated: false });
            } else if (scrollToLatest.current && replies.length) {
              scrollToLatest.current = false;
              listRef.current?.scrollToEnd({ animated: false });
            }
          }}
        >
          {entry.note ? (
            <View style={styles.note}>
              {gate && entry.noteSpoiler ? (
                <HiddenSpoiler gate={gate} />
              ) : (
                <NoteBubble note={entry.note} tagged={mine && entry.noteSpoiler} />
              )}
            </View>
          ) : null}
          {query.isError && !query.isFetchNextPageError ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => query.refetch()}
              style={styles.status}
            >
              <Text variant="label" tone="link">
                Couldn’t load replies. Try again
              </Text>
            </Pressable>
          ) : query.isPending && entry.commentCount ? (
            <ActivityIndicator style={styles.status} color={tokens.text.secondary} />
          ) : (
            <>
              {query.hasNextPage ? (
                <Pressable
                  accessibilityRole="button"
                  style={styles.status}
                  disabled={query.isFetching}
                  onPress={async () => {
                    prepend.current = true;
                    const page = await query.fetchNextPage();
                    if (page.isError) prepend.current = false;
                  }}
                >
                  <Text variant="label" style={styles.link}>
                    {query.isFetchingNextPage
                      ? "Loading…"
                      : query.isFetchNextPageError
                        ? "Try again"
                        : "Earlier replies"}
                  </Text>
                </Pressable>
              ) : null}
              {replies.map((reply) => {
                const own = reply.authorId === viewerId;
                const by = own ? "You" : reply.displayName || "Someone";
                return (
                  <View key={reply.id} style={styles.reply}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={own ? "View your profile" : `View ${by}’s profile`}
                      style={styles.identity}
                      hitSlop={{ top: 10, bottom: 10 }}
                      onPress={() => dismiss(() => onProfile(reply.authorId))}
                    >
                      <Avatar
                        name={reply.displayName}
                        size="sm"
                        imageUrl={userAvatarImageUrl(reply.authorId, reply.avatarVersion)}
                      />
                      <Text numberOfLines={1} style={styles.author}>
                        {by}
                      </Text>
                      <Text variant="caption" tone="muted">
                        · {formatRelative(reply.createdAt)}
                      </Text>
                      {own && reply.spoiler ? <SpoilerTag /> : null}
                    </Pressable>
                    <Pressable
                      accessibilityLabel={`Options for ${own ? "your" : `${by}’s`} reply`}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: menu === reply.id }}
                      style={styles.more}
                      onPress={() => {
                        if (reply === replies.at(-1)) scrollToLatest.current = true;
                        setMenu(menu === reply.id ? null : reply.id);
                      }}
                    >
                      <PixelIcon name="more-horizontal" size={16} color={tokens.text.secondary} />
                    </Pressable>
                    {gate && reply.spoiler && !own ? (
                      <View style={styles.indent}>
                        <HiddenSpoiler gate={gate} />
                      </View>
                    ) : (
                      <Text style={styles.body}>{reply.body}</Text>
                    )}
                    {menu === reply.id ? (
                      <Pressable
                        accessibilityRole="button"
                        style={styles.action}
                        disabled={remove.isPending}
                        onPress={async () => {
                          setMenu(null);
                          if (!own) {
                            dismiss(() =>
                              onReport({
                                kind: "comment",
                                userId: reply.authorId,
                                name: reply.displayName,
                                commentId: reply.id,
                              }),
                            );
                            return;
                          }
                          if (
                            await confirm({
                              title: "Delete your reply?",
                              confirmLabel: "Delete",
                              destructive: true,
                            })
                          )
                            remove.mutate(reply.id);
                        }}
                      >
                        <Text variant="label" tone={own ? "danger" : "primary"}>
                          {own ? "Delete reply" : "Report reply"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
            </>
          )}
        </ScrollView>
      </ListGesture>
      <View style={styles.composer}>
        {problem ? (
          <Text variant="label" accessibilityRole="alert" tone="danger">
            {problem}
          </Text>
        ) : null}
        <View style={styles.controls}>
          <TextInput
            multiline
            numberOfLines={Platform.OS === "web" ? 1 : undefined}
            autoFocus={entry.commentCount === 0}
            accessibilityLabel={Platform.OS === "ios" && !text ? undefined : prompt}
            placeholder={prompt}
            placeholderTextColor={tokens.text.secondary}
            value={text}
            onChangeText={(body) => updateDraft(body, !!draft?.spoiler)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            maxLength={1000}
            style={[
              styles.input,
              Platform.OS === "web" ? webField : { minHeight: 44, maxHeight: 110 },
              focused && styles.focused,
            ]}
            testID="reply-input"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send reply"
            disabled={!canSend}
            onPress={() => {
              if (canSend && draft) {
                setProblem(null);
                send.mutate(draft);
              }
            }}
            style={({ pressed }) => [
              styles.send,
              canSend && styles.enabled,
              pressed && styles.pressed,
            ]}
          >
            {send.isPending ? (
              <ActivityIndicator color={tokens.text.secondary} />
            ) : (
              <Text style={styles.sendLabel} tone={canSend ? "onAccent" : "secondary"}>
                Send
              </Text>
            )}
          </Pressable>
        </View>
        <View style={styles.audience}>
          <Checkbox
            label="Spoiler"
            style={{ minHeight: 44 }}
            checked={!!draft?.spoiler}
            onChange={(value) => updateDraft(text, value)}
          />
          <Text variant="caption" tone="muted" style={styles.grow}>
            {team
              ? "Visible to friends of every player"
              : mine
                ? "Visible to your friends"
                : `Visible to ${name} and mutual friends`}
          </Text>
          {length >= SCORE_COMMENT_LIMIT - 30 ? (
            <Text variant="caption" tone={length > SCORE_COMMENT_LIMIT ? "danger" : "muted"}>
              {length}/{SCORE_COMMENT_LIMIT}
            </Text>
          ) : null}
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: 0 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 12, marginBottom: 12 },
  grow: { flex: 1, minWidth: 0 },
  close: {
    width: 44,
    height: 44,
    marginRight: -12,
    alignItems: "center",
    justifyContent: "center",
  },
  scoreBox: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.sm,
    borderColor: tokens.border.default,
  },
  score: { ...scoreType(10), lineHeight: 14 },
  list: { flexGrow: 0, flexShrink: 1 },
  note: { marginBottom: 6 },
  status: { alignItems: "center", justifyContent: "center", height: 44 },
  link: { color: tokens.neon.pinkTint },
  reply: { paddingBottom: 6, paddingTop: 10 },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginRight: 44,
    alignSelf: "flex-start",
  },
  author: { ...bodyType("semibold"), fontSize: 14, marginLeft: 4, flexShrink: 1 },
  more: {
    position: "absolute",
    right: 0,
    top: 0,
    height: 44,
    width: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  indent: { marginLeft: 34 },
  body: { marginLeft: 34, fontSize: 16, lineHeight: 22 },
  action: {
    alignSelf: "flex-end",
    padding: 12,
    marginTop: 6,
    backgroundColor: tokens.bg.raised,
    borderRadius: tokens.radius.sm,
  },
  composer: { borderTopWidth: 1, borderColor: tokens.border.default, paddingTop: 16, gap: 8 },
  controls: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    ...bodyType(),
    fontSize: 16,
    lineHeight: 22,
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: tokens.bg.surface,
    borderColor: tokens.border.default,
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.sm,
    color: tokens.text.primary,
    outlineWidth: 0,
  },
  focused: { borderColor: tokens.neon.pink },
  send: {
    width: 72,
    height: 44,
    backgroundColor: tokens.bg.raised,
    borderRadius: tokens.radius.sm,
    justifyContent: "center",
    alignItems: "center",
  },
  sendLabel: { ...bodyType("semibold") },
  enabled: { backgroundColor: tokens.neon.pink },
  pressed: { opacity: 0.75 },
  audience: { flexDirection: "row", alignItems: "center", gap: 12 },
});

// Older notifications may still refer to a teammate. Always open the owner’s conversation.
type ThreadOwner = ScoreIdentity &
  Pick<GameStandingsEntry, "note" | "noteSpoiler" | "commentCount" | "scoreValue">;
export function findThreadOwner(
  entries: GameStandingsEntry[] | undefined,
  id: string | undefined,
): ThreadOwner | undefined {
  if (!id) return;
  return entries?.find((entry) => hasScoreCredit(entry, id));
}
