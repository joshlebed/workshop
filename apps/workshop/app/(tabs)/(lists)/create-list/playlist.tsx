import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { ListColor, SourcePreview } from "@workshop/shared";
import { listKind, type ToggleFeature } from "@workshop/shared/listKinds";
import type { SourceKind } from "@workshop/shared/sourceKinds";
import { LIST_TEMPLATES, type ListTemplate, templateListName } from "@workshop/shared/templates";
import {
  Button,
  Card,
  haptics,
  layout,
  Screen,
  ScreenHeader,
  screenColumnStyle,
  Text,
  TextField,
  tokens,
  useToast,
} from "@workshop/ui";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { createList } from "../../../../src/api/lists";
import { previewSource } from "../../../../src/api/sources";
import { useAuth } from "../../../../src/hooks/useAuth";
import { goBack, openListOverHome } from "../../../../src/lib/goBack";
import { useEscapeToClose } from "../../../../src/lib/shortcuts/useShortcuts";
import { sourceErrorMessage } from "../../../../src/lib/sourceErrors";

function pickString(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

function lookupTemplate(id: string): ListTemplate {
  return (
    LIST_TEMPLATES.find((t) => t.id === id) ?? LIST_TEMPLATES.find((t) => t.id === "album_shelf")!
  );
}

// Per-source-kind copy + payload shape. New source kinds add an entry here;
// the screen body is otherwise kind-agnostic.
interface SourceCopy {
  lead: string;
  defaultPrompt: string;
  fieldLabel: string;
  placeholder: string;
  hint: string;
  submitLabel: string;
  checkingLabel: string;
  errorFallback: string;
  createErrorFallback: string;
}

const SOURCE_COPY: Record<SourceKind, SourceCopy> = {
  spotify_playlist: {
    lead: "Paste a Spotify playlist link",
    defaultPrompt: "Every album on the playlist becomes a row on your shelf.",
    fieldLabel: "Playlist link",
    placeholder: "https://open.spotify.com/playlist/…",
    hint: "The playlist has to be public. No Spotify sign-in needed.",
    submitLabel: "Create shelf",
    checkingLabel: "Looking at the playlist…",
    errorFallback: "Couldn't read that playlist. Check the link and try again.",
    createErrorFallback: "Couldn't create the album shelf. Try again in a moment.",
  },
  letterboxd_list: {
    lead: "Paste a Letterboxd list link",
    defaultPrompt: "Every film on the list becomes a row here.",
    fieldLabel: "List link",
    placeholder: "https://letterboxd.com/name/list/…",
    hint: "The list has to be public. No Letterboxd sign-in needed.",
    submitLabel: "Create watchlist",
    checkingLabel: "Looking at the list…",
    errorFallback: "Couldn't read that list. Check the link and try again.",
    createErrorFallback: "Couldn't create the watchlist. Try again in a moment.",
  },
  // letterboxd_match never routes through this screen (it's attached as an
  // autoSource with no URL prompt); the entry keeps the record exhaustive
  // for the SourceKind union.
  letterboxd_match: {
    lead: "Letterboxd match",
    defaultPrompt: "Workshop matches films across members' Letterboxd watchlists.",
    fieldLabel: "",
    placeholder: "",
    hint: "",
    submitLabel: "Create list",
    checkingLabel: "Checking…",
    errorFallback: "Couldn't set up Letterboxd matching. Try again in a moment.",
    createErrorFallback: "Couldn't create the list. Try again in a moment.",
  },
};

function buildConfig(kind: SourceKind, rawUrl: string): Record<string, unknown> {
  switch (kind) {
    case "spotify_playlist":
      return { spotifyPlaylistUrl: rawUrl };
    case "letterboxd_list":
      return { letterboxdUrl: rawUrl };
    case "letterboxd_match":
      return {};
  }
}

const PREVIEW_DEBOUNCE_MS = 500;

export default function CreateListPlaylist() {
  const params = useLocalSearchParams<{
    template?: string;
    name?: string;
    emoji?: string;
    color?: string;
    description?: string;
    modules?: string;
    step?: string;
    steps?: string;
  }>();
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const template = lookupTemplate(pickString(params.template));
  // The customize step only routes us here if the template declares a source.
  // Fall through to spotify_playlist if a stale link arrives without one so
  // we never crash; the create call below would just no-op.
  const sourceKind: SourceKind = template.requiresSource?.kind ?? "spotify_playlist";
  const copy = SOURCE_COPY[sourceKind];

  // Straight from the picker (4.3) there is no name yet: the playlist's own
  // name is used once the preview arrives, else the template's.
  const givenName = pickString(params.name);
  const emoji = pickString(params.emoji) || template.defaults.emoji;
  const step = Number(pickString(params.step)) || 2;
  const steps = Math.max(step, Number(pickString(params.steps)) || 2);
  const color = (pickString(params.color) || template.defaults.color) as ListColor;
  const description = pickString(params.description);
  // Features chosen in Customize (comma list), kept to what the kind offers.
  const offered = listKind(template.defaults.itemKind).features;
  const modulesParam = pickString(params.modules);
  const modules: ToggleFeature[] = modulesParam
    ? offered.filter((f) => modulesParam.split(",").includes(f))
    : template.defaults.modules;

  const [url, setUrl] = useState("");
  const trimmedUrl = url.trim();
  const [debouncedUrl, setDebouncedUrl] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedUrl(trimmedUrl), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [trimmedUrl]);

  const previewQuery = useQuery({
    queryKey: queryKeys.sourcePreview.forKind(sourceKind, debouncedUrl),
    queryFn: () =>
      previewSource(
        {
          kind: sourceKind,
          config: buildConfig(sourceKind, debouncedUrl),
        },
        token,
      ),
    enabled: !!token && debouncedUrl.length > 0,
    retry: false,
    staleTime: 60_000,
  });

  const previewError = previewQuery.isError
    ? sourceErrorMessage(previewQuery.error, copy.errorFallback, "creation")
    : null;
  const preview: SourcePreview | null =
    previewQuery.isSuccess && previewQuery.data.preview.kind === sourceKind
      ? previewQuery.data.preview
      : null;
  const previewing = previewQuery.isFetching && !previewQuery.isSuccess;

  const canSubmit = !!preview && trimmedUrl === debouncedUrl;
  const name = (givenName || previewName(preview) || templateListName(template)).slice(0, 80);

  const mutation = useMutation({
    mutationFn: () =>
      createList(
        {
          name,
          emoji,
          color,
          itemKind: template.defaults.itemKind,
          modules,
          ...(description.length > 0 ? { description } : {}),
          sources: [
            {
              kind: sourceKind,
              config: buildConfig(sourceKind, trimmedUrl),
            },
          ],
        },
        token,
      ),
    // A create: `success`, on the tap.
    onMutate: () => haptics.success(),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.lists.all });
      // Home directly beneath the new list, so back goes home (3.8).
      openListOverHome(res.list.id);
    },
    onError: (e) => {
      showToast({
        message: sourceErrorMessage(e, copy.createErrorFallback, "creation"),
        tone: "danger",
      });
    },
  });

  const isFocused = useIsFocused();
  useEscapeToClose(() => goBack("/create-list/type"), isFocused);

  return (
    <Screen style={styles.root}>
      <ScreenHeader
        leading="back"
        onLeadingPress={() => goBack("/create-list/type")}
        leadingTestID="source-playlist-back"
        center={
          <View style={styles.stepDots} role="img" accessibilityLabel={`Step ${step} of ${steps}`}>
            {Array.from({ length: steps }, (_, i) => `step-${i}`).map((key, i) => (
              <View key={key} style={[styles.stepDot, i < step ? styles.stepDotActive : null]} />
            ))}
          </View>
        }
        trailing={<View style={styles.headerSpacer} />}
      />

      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.body, screenColumnStyle]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        bottomOffset={tokens.space.lg}
      >
        <View style={styles.intro}>
          <Text variant="title">{copy.lead}</Text>
          <Text tone="secondary">{template.requiresSource?.promptCopy ?? copy.defaultPrompt}</Text>
        </View>

        <View style={styles.field}>
          <TextField
            label={copy.fieldLabel}
            testID="source-playlist-url"
            value={url}
            onChangeText={setUrl}
            placeholder={copy.placeholder}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            keyboardType="url"
            maxLength={2048}
          />
          {previewing ? (
            <View style={styles.previewStatus}>
              <ActivityIndicator
                color={tokens.text.muted}
                size="small"
                accessibilityLabel="Loading"
              />
              <Text variant="caption" tone="muted">
                {copy.checkingLabel}
              </Text>
            </View>
          ) : null}
          {!previewing && previewError ? (
            <Text
              variant="caption"
              tone="danger"
              testID="source-playlist-error"
              accessibilityRole="alert"
            >
              {previewError}
            </Text>
          ) : null}
          <Text variant="caption" tone="muted">
            {copy.hint}
          </Text>
        </View>

        {preview ? (
          <Card style={styles.previewCard} elevated testID="source-playlist-preview">
            <Text variant="caption" tone="muted">
              Preview
            </Text>
            <SourcePreviewBody preview={preview} />
          </Card>
        ) : null}
      </KeyboardAwareScrollView>

      <KeyboardStickyView offset={{ closed: 0, opened: 0 }}>
        <View style={[styles.footer, screenColumnStyle]}>
          <Button
            testID="source-playlist-submit"
            label={copy.submitLabel}
            size="lg"
            disabled={!canSubmit || mutation.isPending}
            loading={mutation.isPending}
            onPress={() => mutation.mutate()}
            accessibilityHint={`Creates "${name}"`}
          />
        </View>
      </KeyboardStickyView>
    </Screen>
  );
}

function previewName(preview: SourcePreview | null): string | null {
  if (!preview) return null;
  if (preview.kind === "spotify_playlist") return preview.name || null;
  if (preview.kind === "letterboxd_list") {
    return preview.slug === "watchlist" ? `${preview.username}'s watchlist` : preview.slug;
  }
  return null;
}

function SourcePreviewBody({ preview }: { preview: SourcePreview }) {
  if (preview.kind === "spotify_playlist") {
    return (
      <>
        <Text variant="heading" numberOfLines={1}>
          {preview.name}
        </Text>
        {preview.ownerName ? (
          <Text tone="secondary" numberOfLines={1}>
            by {preview.ownerName}
          </Text>
        ) : null}
        <Text variant="caption" tone="muted">
          {preview.trackCount} {preview.trackCount === 1 ? "track" : "tracks"}
        </Text>
      </>
    );
  }
  if (preview.kind === "letterboxd_list") {
    return (
      <>
        <Text variant="heading" numberOfLines={1}>
          {preview.slug === "watchlist" ? `${preview.username}'s watchlist` : preview.slug}
        </Text>
        <Text tone="secondary" numberOfLines={1}>
          by {preview.username}
        </Text>
        <Text variant="caption" tone="muted">
          {preview.filmCount} {preview.filmCount === 1 ? "film" : "films"}
        </Text>
      </>
    );
  }
  // letterboxd_match has no URL-derived preview (it never routes here).
  return null;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: tokens.bg.canvas },
  scroll: { flex: 1 },
  stepDots: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "center",
    gap: tokens.space.xsm,
    alignItems: "center",
  },
  stepDot: {
    width: 18,
    height: 3,
    borderRadius: tokens.radius.pill,
    backgroundColor: tokens.border.subtle,
  },
  stepDotActive: { backgroundColor: tokens.accent.default },
  // Balances the leading back button so the step dots sit centred.
  headerSpacer: { width: tokens.hit },
  body: {
    paddingHorizontal: layout.gutter,
    paddingTop: tokens.space.sm,
    paddingBottom: tokens.space.lg,
    gap: tokens.space.xl,
  },
  footer: {
    paddingHorizontal: layout.gutter,
    paddingTop: tokens.space.md,
    paddingBottom: tokens.space.xxl,
    backgroundColor: tokens.bg.canvas,
  },
  intro: { gap: tokens.space.xs },
  previewCard: {
    gap: tokens.space.xs,
    borderColor: tokens.accent.default,
    borderWidth: 1,
  },
  field: { gap: tokens.space.sm },
  previewStatus: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingTop: tokens.space.xs,
  },
});
