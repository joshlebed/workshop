// Letterboxd-match surface on the list-detail screen (`letterboxd` module):
//
//   1. Connect banner — shown while the viewer hasn't linked a Letterboxd
//      username (account-level, set once, reused by every match list).
//   2. Suggestions — pending films members brought from Letterboxd. Each row
//      shows who's in; "I'm in" records the viewer's acceptance (the first
//      acceptance from a non-suggester promotes the film into the list) and
//      offers to open the film on Letterboxd so they can add it to their
//      real watchlist (Workshop can't write to Letterboxd — no public API).
//   3. Suggest input — paste a letterboxd.com/film/… URL to bring a film.
//
// Match results themselves (films on ≥2 members' watchlists) render in the
// regular ItemList below; this panel owns everything above it.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { Item, List, ListMemberSummary } from "@workshop/shared";
import {
  alpha,
  Button,
  Card,
  confirm,
  haptics,
  Icon,
  layout,
  openExternalUrl,
  SectionHeader,
  Text,
  TextField,
  tokens,
  useToast,
} from "@workshop/ui";
import { useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { acceptItem, fetchLetterboxdStatus, suggestFilm } from "../../api/letterboxd";
import { useAuth } from "../../hooks/useAuth";
import { FAILURE_TOAST_KEY, failureMessage } from "../../lib/errorCopy";

interface Props {
  list: List;
  members: ListMemberSummary[];
  suggested: Item[];
  token: string | null;
  accent: string;
  /** Kick the match source sync (the header ↻) — used right after connecting. */
  onRequestSync: () => void;
}

export function LetterboxdPanel({ list, members, suggested, token, accent, onRequestSync }: Props) {
  const { user, connectLetterboxd } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const selfId = user?.id ?? null;
  const connected = !!user?.letterboxdUsername;

  const statusQuery = useQuery({
    queryKey: queryKeys.letterboxd.status(list.id),
    queryFn: () => fetchLetterboxdStatus(list.id, token),
    enabled: !!token,
    staleTime: 30_000,
  });
  const connectedCount =
    statusQuery.data?.members.filter((m) => m.letterboxdUsername !== null).length ?? null;

  const [username, setUsername] = useState("");
  const connectMutation = useMutation({
    mutationFn: (name: string) => connectLetterboxd(name),
    // Haptics fire on the tap (`onMutate`), not on the server's answer.
    onMutate: () => haptics.light(),
    onSuccess: (filmCount) => {
      showToast({
        message: `Letterboxd connected. ${filmCount} ${filmCount === 1 ? "film" : "films"} on your watchlist.`,
        tone: "success",
      });
      // Not returned: Connect stops loading when the account is connected.
      void queryClient.invalidateQueries({ queryKey: queryKeys.letterboxd.status(list.id) });
      // Re-run the match now that a new watchlist participates.
      onRequestSync();
    },
    onError: (e) => {
      showToast({
        key: FAILURE_TOAST_KEY,
        message: failureMessage(e, "Couldn't connect that Letterboxd account."),
        tone: "danger",
      });
    },
  });

  const [suggestUrl, setSuggestUrl] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);
  const suggestMutation = useMutation({
    mutationFn: (letterboxdUrl: string) => suggestFilm(list.id, { letterboxdUrl }, token),
    onMutate: () => haptics.light(),
    onSuccess: () => {
      setSuggestUrl("");
      setSuggestOpen(false);
      // The form has closed; the suggestion appears when the refetch lands.
      void queryClient.invalidateQueries({ queryKey: queryKeys.items.byList(list.id) });
      showToast({
        message: "Suggested. It joins the list when someone accepts it.",
        tone: "success",
      });
    },
    onError: (e) => {
      showToast({
        key: FAILURE_TOAST_KEY,
        message: failureMessage(
          e,
          "Couldn't suggest that film. Paste the link to its page on letterboxd.com.",
        ),
        tone: "danger",
      });
    },
  });

  const acceptMutation = useMutation({
    mutationFn: (item: Item) => acceptItem(item.id, token),
    onMutate: () => haptics.light(),
    onSuccess: async (_res, item) => {
      // Ask about Letterboxd right away, but stay pending until the row says
      // "You're in": its "I'm in" button takes another tap before then.
      const refreshed = queryClient.invalidateQueries({
        queryKey: queryKeys.items.byList(list.id),
      });
      const c = item.content as { letterboxdUrl?: string };
      if (c.letterboxdUrl) {
        const open = await confirm({
          title: "Add it on Letterboxd too?",
          message: "Open the film's page to add it to your watchlist.",
          confirmLabel: "Open Letterboxd",
        });
        if (open) openExternalUrl(c.letterboxdUrl);
      }
      await refreshed;
    },
    onError: (e) => {
      showToast({
        key: FAILURE_TOAST_KEY,
        message: failureMessage(e, "Couldn't accept that suggestion."),
        tone: "danger",
      });
    },
  });

  const nameOf = (userId: string): string =>
    userId === selfId
      ? "you"
      : (members.find((m) => m.userId === userId)?.displayName ?? "someone");

  return (
    <View style={styles.root}>
      {!connected ? (
        <Card style={styles.connectCard} elevated testID="letterboxd-connect-banner">
          <Text variant="heading">Compare watchlists</Text>
          <Text variant="caption" tone="secondary">
            Find films that two or more of you want to see.
          </Text>
          <View style={styles.connectRow}>
            <TextField
              testID="letterboxd-username-input"
              value={username}
              onChangeText={setUsername}
              placeholder="Letterboxd username"
              accessibilityLabel="Letterboxd username"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
              onSubmitEditing={() => {
                if (username.trim()) connectMutation.mutate(username.trim());
              }}
            />
            <Button
              testID="letterboxd-connect-submit"
              label="Connect"
              size="md"
              disabled={!username.trim() || connectMutation.isPending}
              loading={connectMutation.isPending}
              onPress={() => connectMutation.mutate(username.trim())}
            />
          </View>
        </Card>
      ) : null}

      {suggested.length > 0 ? (
        <View style={styles.suggestions} testID="letterboxd-suggestions">
          <SectionHeader title="Suggestions" inset={false} first={connected} />
          {suggested.map((item) => {
            const lb = item.letterboxd;
            const acceptances = lb?.acceptances ?? [];
            const accepted = !!selfId && acceptances.some((a) => a.userId === selfId);
            const c = item.content as { posterUrl?: string; year?: number; letterboxdUrl?: string };
            const suggesterName = nameOf(item.addedBy);
            const inNames = acceptances.map((a) => nameOf(a.userId));
            return (
              <View key={item.id} style={styles.suggestionRow} testID={`suggestion-${item.id}`}>
                {c.posterUrl ? (
                  <Image
                    source={{ uri: c.posterUrl }}
                    style={styles.poster}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <View style={[styles.poster, { backgroundColor: alpha(accent, 0.12) }]}>
                    <Text>🎬</Text>
                  </View>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${item.title} on Letterboxd`}
                  onPress={() => openExternalUrl(c.letterboxdUrl ?? item.url)}
                  style={styles.suggestionBody}
                >
                  <Text variant="label" numberOfLines={1}>
                    {item.title}
                    {c.year ? (
                      <Text variant="label" tone="muted">
                        {" "}
                        ({c.year})
                      </Text>
                    ) : null}
                  </Text>
                  <Text variant="caption" tone="muted" numberOfLines={1}>
                    Suggested by {suggesterName}
                    {inNames.length > 0 ? ` · in: ${inNames.join(", ")}` : ""}
                  </Text>
                </Pressable>
                {accepted ? (
                  <View style={styles.acceptedTag}>
                    <Icon name="check" size={12} tone="muted" />
                    <Text variant="caption" tone="muted">
                      You're in
                    </Text>
                  </View>
                ) : (
                  <Button
                    testID={`suggestion-accept-${item.id}`}
                    label="I'm in"
                    size="md"
                    variant="secondary"
                    disabled={acceptMutation.isPending}
                    onPress={() => acceptMutation.mutate(item)}
                  />
                )}
              </View>
            );
          })}
        </View>
      ) : null}

      {suggestOpen ? (
        <View style={styles.suggestForm}>
          <TextField
            testID="letterboxd-suggest-input"
            value={suggestUrl}
            onChangeText={setSuggestUrl}
            placeholder="https://letterboxd.com/film/…"
            accessibilityLabel="Letterboxd film link"
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            keyboardType="url"
            style={styles.input}
            onSubmitEditing={() => {
              if (suggestUrl.trim()) suggestMutation.mutate(suggestUrl.trim());
            }}
          />
          <Button
            testID="letterboxd-suggest-submit"
            label="Suggest"
            size="md"
            disabled={!suggestUrl.trim() || suggestMutation.isPending}
            loading={suggestMutation.isPending}
            onPress={() => suggestMutation.mutate(suggestUrl.trim())}
          />
          <Button
            label="Cancel"
            size="md"
            variant="secondary"
            onPress={() => {
              setSuggestOpen(false);
              setSuggestUrl("");
            }}
          />
        </View>
      ) : (
        <View style={styles.footerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Suggest a film from Letterboxd"
            onPress={() => setSuggestOpen(true)}
            testID="letterboxd-suggest-open"
            style={({ pressed }) => [styles.suggestLink, pressed && styles.suggestLinkPressed]}
          >
            <Icon name="plus" size={12} color={accent} />
            <Text variant="caption" style={{ color: accent }}>
              Suggest a film from Letterboxd
            </Text>
          </Pressable>
          {connectedCount !== null ? (
            <Text variant="caption" tone="muted" testID="letterboxd-connected-count">
              {connectedCount} of {members.length} connected
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: layout.gutter,
    paddingBottom: tokens.space.sm,
    gap: tokens.space.sm,
  },
  connectCard: {
    gap: tokens.space.sm,
    padding: tokens.space.lg,
  },
  connectRow: {
    flexDirection: "row",
    gap: tokens.space.sm,
    alignItems: "center",
  },
  input: { flex: 1 },
  suggestions: { gap: tokens.space.sm },
  suggestionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
  },
  poster: {
    width: 36,
    height: 54,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  suggestionBody: {
    flex: 1,
    minWidth: 0,
    minHeight: tokens.hit,
    justifyContent: "center",
    gap: tokens.space.xxs,
  },
  acceptedTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
  },
  suggestForm: {
    flexDirection: "row",
    gap: tokens.space.sm,
    alignItems: "center",
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.space.sm,
  },
  suggestLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xsm,
    minHeight: tokens.hit,
  },
  suggestLinkPressed: { opacity: 0.7 },
});
