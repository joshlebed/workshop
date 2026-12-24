import { useMutation, useQueryClient } from "@tanstack/react-query";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { DeskThread, Report } from "@workshop/shared/feedbackDesk";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { adminFeedbackQueryKey, replyToFeedback } from "../api/feedback";
import { ProfileName } from "../components/ProfileName";
import { Conversation } from "../feedback/Conversation";
import { useReplyDraft, useReplyImages } from "../feedback/FeedbackProvider";
import { replyErrorMessage } from "../feedback/threads";
import { useAuth } from "../hooks/useAuth";
import { shortCommit } from "../lib/buildInfoModel";
import { feedbackScreenLabel } from "../lib/feedback";
import { Avatar, Button, PixelIcon, Text, tokens, useToast } from "../theme";
import { MoveDialog, useMove } from "./DeskDialogs";
import {
  Action,
  Bar,
  Failure,
  Field,
  Loading,
  platform,
  quantity,
  s,
  sender,
  stateName,
} from "./deskParts";
import { useAction, useThread } from "./feedbackQuery";
import { useAdminRoute } from "./useAdminRoute";

type Props = {
  outside: boolean;
  blocked: boolean;
  next?: (() => void) | undefined;
  split: boolean;
  id: string;
  back: () => void;
};
export function ThreadPage(props: Props) {
  const query = useThread(props.id);
  if (!query.data)
    return (
      <Loading
        error={query.error}
        reload={() => void query.refetch()}
        back={props.split ? undefined : props.back}
      />
    );
  return <Thread {...props} data={query.data} refresh={() => void query.refetch()} />;
}
function Thread({
  id,
  split,
  outside,
  next,
  blocked,
  back,
  data,
  refresh,
}: Props & { data: DeskThread; refresh: () => void }) {
  const { item, report: r } = data;
  const { token } = useAuth();
  const { showToast } = useToast();
  const client = useQueryClient();
  const { params, go } = useAdminRoute();
  const { action, move } = useMove();
  const [confirm, setConfirm] = useState<Report | null>(null);
  const [draft, setDraft] = useReplyDraft(`admin:${id}`);
  const attachments = useReplyImages(`admin:${id}`);
  const [version, setVersion] = useReplyDraft(`version:${id}`);
  // Saving a private note and closing a thread also bump the write revision.
  // Ask for a review only if the conversation itself changed under this draft.
  const latest = item.messages?.at(-1)?.id ?? id;
  const hasImages = attachments.picking || attachments.images.length > 0;
  const stale = (!!draft || hasImages) && !!version && version !== latest;
  const edit = (text: string) => {
    if (!hasImages && (!text || !draft)) setVersion(text ? latest : "");
    setDraft(text);
  };
  const send = useMutation({
    mutationFn: () =>
      replyToFeedback(token, id, {
        body: draft.trim(),
        revision: r.revision,
        ...(attachments.imageKeys.length ? { imageKeys: attachments.imageKeys } : {}),
      }),
    onSuccess: async ({ delivery }) => {
      setDraft("");
      setVersion("");
      attachments.clear();
      showToast({
        message: delivery.pushed
          ? "Reply sent and pushed"
          : delivery.devices
            ? "Reply saved to inbox. Push failed."
            : "Reply sent to inbox.",
        tone: "success",
      });
      await client.invalidateQueries({ queryKey: adminFeedbackQueryKey });
    },
  });
  return (
    <Conversation
      admin
      matchId={params.match}
      original={item}
      messages={item.messages ?? []}
      player={item.user}
      canReply
      attachments={{
        ...attachments,
        addImages: async (files) => {
          if (!draft && !hasImages) setVersion(latest);
          await attachments.addImages(files);
        },
      }}
      draft={draft}
      onDraft={edit}
      sending={send.isPending}
      disabled={stale || action.isPending || blocked || !!send.error}
      readOnly={blocked}
      recipient={sender(r)}
      sendError={
        stale
          ? "This thread changed. Review the latest messages before sending."
          : send.error
            ? replyErrorMessage(send.error)
            : null
      }
      onSend={() => send.mutate()}
      header={(tools) => (
        <View>
          <Bar
            back={split ? undefined : back}
            action={
              <View style={s.apart}>
                <Action
                  label={
                    action.isPending ? "Saving…" : r.state === "open" ? "Close thread" : "Reopen"
                  }
                  disabled={blocked || send.isPending || action.isPending}
                  onPress={() => {
                    if (r.state === "open" && r.fromAdmin === null) setConfirm(r);
                    else move([r], r.state === "closed" ? "open" : "closed");
                  }}
                />
                {!outside && next && (
                  <Pressable
                    accessibilityLabel="Next thread"
                    accessibilityRole="button"
                    onPress={next}
                    style={s.row}
                  >
                    <Text variant="label" tone="secondary">
                      Next
                    </Text>
                    <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
                  </Pressable>
                )}
              </View>
            }
          >
            <View style={s.row}>
              {split && (
                <Avatar
                  name={sender(r)}
                  imageUrl={userAvatarImageUrl(r.user.id, r.user.avatarVersion)}
                />
              )}
              <View style={s.flex}>
                <ProfileName userId={r.user.id} variant="heading" tone="primary">
                  {sender(r)}
                </ProfileName>
                <Text tone="secondary" variant="caption" numberOfLines={1}>
                  {[
                    stateName[r.state],
                    item.screen
                      ? (feedbackScreenLabel(item.screen, item.game?.title) ?? item.screen)
                      : item.game?.title,
                    platform(r),
                    r.appVersion,
                    item.commitSha && shortCommit(item.commitSha),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            </View>
          </Bar>
          {confirm && (
            <MoveDialog
              reports={[confirm]}
              close={() => setConfirm(null)}
              done={() => setConfirm(null)}
            />
          )}
          <View
            style={[
              s.row,
              {
                paddingHorizontal: 16,
                gap: 10,
                borderBottomWidth: 1,
                borderColor: tokens.border.subtle,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              disabled={blocked}
              onPress={() => go({ panel: "tasks" })}
              style={({ pressed }) => [s.row, s.flex, { minHeight: 44 }, pressed && s.faded]}
            >
              <PixelIcon name="link" color={tokens.neon.pinkTint} size={16} />
              <Text variant="label" numberOfLines={1} tone="link" style={{ flexShrink: 1 }}>
                {r.taskLabel || "Link task"}
              </Text>
              {r.taskCount > 1 && (
                <Text variant="caption" tone="secondary">
                  +{r.taskCount - 1}
                </Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={blocked}
              onPress={() => go({ panel: "topics" })}
              style={({ pressed }) => [
                s.action,
                { maxWidth: "34%" },
                (pressed || blocked) && s.faded,
              ]}
            >
              <Text variant="label" tone="link" numberOfLines={1}>
                {r.topics?.length
                  ? r.topics.length === 1
                    ? `# ${r.topics[0]}`
                    : quantity(r.topics.length, "topic")
                  : "Group"}
              </Text>
            </Pressable>
            <Action
              label={item.adminNote ? "Details •" : "Details"}
              onPress={() => go({ panel: "details" })}
              disabled={blocked}
            />
            <View style={[s.row, { gap: 0 }]}>{tools}</View>
          </View>
          {action.error && (
            <Failure
              error={action.error}
              reload={() => {
                action.reset();
                refresh();
              }}
            />
          )}
          {outside && !blocked && (
            <View
              style={[
                s.apart,
                { paddingHorizontal: 16, minHeight: 40, backgroundColor: tokens.bg.surface },
              ]}
            >
              <Text variant="label" style={s.flex}>
                Outside the current list
              </Text>
              {next && <Action label="Next thread" onPress={next} />}
            </View>
          )}
        </View>
      )}
      sendErrorAction={
        <Action
          label={stale ? "I reviewed the thread" : "Refresh conversation"}
          onPress={() => {
            if (stale) setVersion(latest);
            else refresh();
            send.reset();
          }}
        />
      }
    />
  );
}

export function Details({ id, back }: { id: string; back: () => void }) {
  const query = useThread(id);
  if (!query.data)
    return <Loading error={query.error} back={back} reload={() => void query.refetch()} />;
  return <Manage data={query.data} back={back} refresh={() => void query.refetch()} />;
}

/** The exact code the sender was running, in full. Older reports recorded neither. */
function SenderBuild({ item }: { item: DeskThread["item"] }) {
  return (
    <View style={s.tight} testID="feedback-build-info">
      <Text variant="caption" tone="secondary" selectable>
        Commit: {item.commitSha ?? "not recorded"}
      </Text>
      {/* The web has no EAS update. */}
      {item.updateId || item.platform !== "web" ? (
        <Text variant="caption" tone="secondary" selectable>
          Update: {item.updateId ?? "not recorded"}
        </Text>
      ) : null}
    </View>
  );
}

function Manage({
  data,
  back,
  refresh,
}: {
  data: DeskThread;
  back: () => void;
  refresh: () => void;
}) {
  const { report: r, item } = data;
  const [{ revision, state }] = useState(r);
  const { go } = useAdminRoute();
  const [noteDraft, setNoteDraft] = useReplyDraft(`note:${r.id}`);
  const note = noteDraft ? noteDraft.slice(1) : (item.adminNote ?? "");
  const action = useAction();
  const email = item.user.email;
  const place = item.screen
    ? (feedbackScreenLabel(item.screen, item.game?.title) ?? item.screen)
    : item.game?.title;
  return (
    <View style={s.flex}>
      <Bar back={back}>
        <Text variant="heading" numberOfLines={1}>
          {sender(r)}
        </Text>
      </Bar>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.pad}
      >
        <Text tone="secondary">
          {[
            place,
            item.periodKey,
            item.platform === "ios" ? "iOS" : item.platform === "web" ? "Web" : item.platform,
            item.appVersion,
            formatRelative(item.createdAt),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <SenderBuild item={item} />
        {email && (
          <Action
            label={email}
            onPress={() => openExternalUrl(`mailto:${email}?subject=Your%20HighScore%20feedback`)}
          />
        )}
        <Action
          label="All feedback from this player"
          onPress={() => go({ tab: "feedback", filter: "all", player: r.user.id })}
        />
        <Action
          label={r.topics?.length ? `Topics / ${r.topics.join(", ")}` : "Add to a topic"}
          onPress={() => go({ panel: "topics" })}
        />
        <Field
          label="Private note / admins only"
          value={note}
          set={(value) => setNoteDraft(`:${value}`)}
          multi
          limit={2000}
          placeholder="What should the team know?"
        />
        <Failure
          error={action.error}
          reload={() => {
            refresh();
            back();
          }}
        />
        <Button
          label="Save private note"
          loading={action.isPending}
          onPress={() =>
            action.mutate(
              {
                kind: "triage",
                id: r.id,
                revision,
                state,
                adminNote: note,
              },
              {
                onSuccess: () => {
                  setNoteDraft("");
                  back();
                },
              },
            )
          }
        />
      </ScrollView>
    </View>
  );
}
