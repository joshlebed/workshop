// The Profile page's rows and sections (`YouPage.tsx`, /profile): ruled
// groups, link and info rows, the admin group, blocked users and account
// deletion. Kept apart from the page so each keeps its own rules and tests.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { copyToClipboard } from "@workshop/ui/clipboard";
import { goBack } from "@workshop/ui/navigation";
import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ImpersonationStatus } from "../admin/ImpersonationPanel";
import { fetchGlobalBestSettings } from "../api/globalBest";
import { blockedUsersQueryKey, fetchBlockedUsers, unblockUser } from "../api/moderation";
import { ExperimentSheet } from "../clipboard/ExperimentSheet";
import { useExperiment } from "../clipboard/useExperiment";
import { GlobalBestSheet } from "../games/components/GlobalBestSheet";
import { useAuth } from "../hooks/useAuth";
import {
  ACCOUNT_DELETION_CONSEQUENCES,
  accountDeletionBlockReason,
  accountDeletionErrorMessage,
  type DeletionStep,
  nextDeletionStep,
} from "../lib/accountDeletion";
import { BUILD_INFO } from "../lib/buildInfo";
import { buildDetails, buildLabel } from "../lib/buildInfoModel";
import { Avatar, Button, PixelIcon, sectionLabelType, Text, tokens, useToast } from "../theme";

/**
 * Admins only (and an impersonated session, which needs its way back): the
 * dashboard link sits above Account because the operator opens it daily.
 * Everyone else gets nothing here.
 */
export function AdminGroup() {
  const { user, impersonation } = useAuth();
  const router = useRouter();
  const experiment = useExperiment();
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();

  // Impersonation swaps the whole session — drop every cached query so no
  // other user's data leaks across accounts, then land on home.
  const onAuthSessionChanged = useCallback(() => {
    queryClient.clear();
    goBack("/");
  }, [queryClient]);

  if (!user?.isAdmin && !impersonation) return null;
  return (
    <Group title="Admin">
      {user?.isAdmin ? (
        <LinkRow
          label="Admin dashboard"
          onPress={() => router.push("/admin")}
          testID="open-admin"
        />
      ) : null}
      {experiment.owner ? (
        <>
          <LinkRow
            label="Experimental features"
            detail={
              experiment.enabled
                ? "Score suggestions on"
                : experiment.paused
                  ? "Score suggestions paused"
                  : "Try score suggestions"
            }
            onPress={() => setOpen(true)}
            testID="open-experiments"
          />
          <ExperimentSheet
            key={experiment.owner}
            owner={experiment.owner}
            enabled={experiment.enabled}
            paused={experiment.paused}
            visible={open}
            close={() => setOpen(false)}
          />
        </>
      ) : null}
      <ImpersonationStatus onSessionChanged={onAuthSessionChanged} />
    </Group>
  );
}

/** An overline plus its ruled rows. Groups are separated by the body gap; rows inside are tight. */
export function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.group}>
      <Text style={styles.sectionLabel}>{title}</Text>
      <View>{children}</View>
    </View>
  );
}

/** One quiet settings row: label, optional detail, chevron. Same shape as the Friends rows. */
export function LinkRow({
  label,
  detail,
  onPress,
  testID,
  chevron = true,
}: {
  label: string;
  detail?: string;
  onPress: () => void;
  testID: string;
  chevron?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed, hovered }) => [styles.row, (pressed || hovered) && styles.rowHover]}
    >
      <View style={styles.rowText}>
        <Text numberOfLines={1}>{label}</Text>
        {detail ? (
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      {chevron ? <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} /> : null}
    </Pressable>
  );
}

/** Whether my scores count toward the daily global best. Opens the choice. */
export function GlobalBestRow() {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: queryKeys.users.globalBest,
    queryFn: () => fetchGlobalBestSettings(token),
    enabled: !!token,
  });
  const sharing = query.data?.sharing;
  // Never offer a choice over an unknown one: a tap then reads it again.
  return (
    <>
      <LinkRow
        label="Global best"
        detail={
          sharing === undefined
            ? query.isError
              ? "Couldn't load. Tap to try again."
              : "Loading…"
            : sharing
              ? "Your scores count, without your name"
              : "Your scores don't count"
        }
        onPress={() => (sharing === undefined ? void query.refetch() : setOpen(true))}
        testID="open-global-best"
      />
      <GlobalBestSheet
        visible={open}
        onClose={() => setOpen(false)}
        token={token}
        sharing={sharing ?? false}
      />
    </>
  );
}

/** Read-only fact: label left, value right. */
export function InfoRow({
  label,
  value,
  testID,
}: {
  label: string;
  value: string;
  testID?: string;
}) {
  return (
    <View style={styles.row} testID={testID}>
      <Text style={styles.rowText} numberOfLines={1}>
        {label}
      </Text>
      <Text tone="secondary" numberOfLines={1} style={styles.rowValue}>
        {value}
      </Text>
    </View>
  );
}

/** Small text-link action (photo actions). Pink = tappable, per DESIGN.md. */
export function TextAction({
  label,
  onPress,
  testID,
  tone = "link",
}: {
  label: string;
  onPress: () => void;
  testID: string;
  tone?: "link" | "secondary";
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} testID={testID} hitSlop={8}>
      {({ pressed, hovered }) => (
        <Text variant="label" tone={tone} style={(pressed || hovered) && styles.textActionHover}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * Who you've blocked (App Store Review Guideline 1.2), as a row with the
 * count that expands inline; Unblock per person. Unblocking does not restore
 * the friendship — they'd have to be re-added.
 */
export function BlockedUsersRow() {
  const { token } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: blockedUsersQueryKey,
    queryFn: () => fetchBlockedUsers(token),
    enabled: !!token,
  });
  const unblock = useMutation({
    mutationFn: (userId: string) => unblockUser(userId, token),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: blockedUsersQueryKey }),
        queryClient.invalidateQueries({ queryKey: ["friends"] }),
      ]);
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't unblock that user."), tone: "danger" });
    },
  });
  const blocked = query.data?.blocked ?? [];
  const count = query.isError ? "?" : String(blocked.length);

  return (
    <View testID="blocked-users">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Blocked users, ${count}`}
        onPress={() => setOpen((o) => !o)}
        testID="blocked-users-toggle"
        style={({ pressed, hovered }) => [styles.row, (pressed || hovered) && styles.rowHover]}
      >
        <Text style={styles.rowText} numberOfLines={1}>
          Blocked users
        </Text>
        <Text tone="secondary" style={styles.rowValue}>
          {count}
        </Text>
        <PixelIcon
          name={open ? "chevron-up" : "chevron-down"}
          size={16}
          color={tokens.text.secondary}
        />
      </Pressable>
      {open ? (
        <View style={blockedStyles.panel}>
          {blocked.length === 0 ? (
            <Text variant="caption" tone="secondary">
              {query.isError ? "Couldn't load your blocked users." : "Nobody blocked."}
            </Text>
          ) : (
            blocked.map((b) => (
              <View key={b.userId} style={blockedStyles.row} testID={`blocked-user-${b.userId}`}>
                <Avatar name={b.displayName} size="sm" />
                <Text style={blockedStyles.name} numberOfLines={1}>
                  {b.displayName?.trim() || "Someone"}
                </Text>
                <Button
                  label="Unblock"
                  variant="secondary"
                  size="md"
                  disabled={unblock.isPending}
                  onPress={() => unblock.mutate(b.userId)}
                  testID={`unblock-${b.userId}`}
                />
              </View>
            ))
          )}
        </View>
      ) : null}
    </View>
  );
}

const blockedStyles = StyleSheet.create({
  panel: { paddingTop: tokens.space.sm, paddingBottom: tokens.space.md, gap: tokens.space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  name: { flex: 1, minWidth: 0 },
});

/**
 * Permanent account deletion, required in-app by App Store Review Guideline
 * 5.1.1(v). Last thing on the page, behind a two-step inline confirmation
 * rather than a modal: the consequences (including the shared Workshop.dev
 * account) stay on screen while the destructive button is visible.
 */
export function DeleteAccountSection() {
  const { token, impersonation, deleteAccount } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<DeletionStep>("idle");

  const blocked = accountDeletionBlockReason({ token, impersonation });
  const deleting = step === "deleting";

  async function onConfirmDelete() {
    setStep((s) => nextDeletionStep(s, "submit"));
    try {
      await deleteAccount();
      // Every cached query belongs to an account that no longer exists.
      queryClient.clear();
      showToast({ message: "Account deleted" });
      // No navigation needed: the auth gate sends a signed-out session to the
      // sign-in screen as soon as the context flips. No restart required.
    } catch (e) {
      // The account still exists — say so instead of pretending otherwise, and
      // leave the confirmation open so the user can retry or back out.
      setStep((s) => nextDeletionStep(s, "failed"));
      showToast({ message: accountDeletionErrorMessage(e), tone: "danger" });
    }
  }

  return (
    <View style={[styles.group, dangerStyles.section]} testID="danger-zone">
      <Text style={styles.sectionLabel}>Delete account</Text>

      {step === "idle" ? null : (
        <View style={dangerStyles.confirmCard} testID="account-delete-confirm-card">
          <Text variant="label">Delete your account permanently?</Text>
          {ACCOUNT_DELETION_CONSEQUENCES.map((line) => (
            <View key={line} style={dangerStyles.consequence}>
              <Text variant="caption" tone="danger">
                ·
              </Text>
              <Text variant="caption" tone="secondary" style={dangerStyles.consequenceText}>
                {line}
              </Text>
            </View>
          ))}
          <View style={dangerStyles.confirmActions}>
            <Button
              testID="account-delete-confirm"
              label="Delete my account"
              variant="danger"
              size="md"
              loading={deleting}
              disabled={deleting}
              onPress={onConfirmDelete}
            />
            <Button
              testID="account-delete-cancel"
              label="Cancel"
              variant="ghost"
              size="md"
              disabled={deleting}
              onPress={() => setStep((s) => nextDeletionStep(s, "cancel"))}
            />
          </View>
        </View>
      )}
      {step === "idle" ? (
        <>
          <Text variant="caption" tone="secondary">
            This permanently deletes your account and all your data in both HighScore and
            Workshop.dev.
          </Text>
          <View style={dangerStyles.actionRow}>
            <Button
              testID="account-delete-open"
              label="Delete account"
              variant="danger"
              size="md"
              disabled={blocked !== null}
              onPress={() => setStep((s) => nextDeletionStep(s, "open"))}
            />
          </View>
          {blocked === "impersonating" ? (
            <Text variant="caption" tone="secondary" testID="account-delete-blocked">
              Stop impersonating before deleting an account.
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

/**
 * The page's last line: the running version and commit, quiet until needed.
 * A tap copies the full details, so a player can paste them to support.
 */
export function BuildFooter() {
  const { showToast } = useToast();
  const label = buildLabel(BUILD_INFO);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`App version ${label}. Copy build details`}
      onPress={() =>
        void copyToClipboard(buildDetails(BUILD_INFO)).then((copied) =>
          showToast({
            message: copied
              ? "Build details copied"
              : "Couldn't copy the build details. Try again.",
            icon: copied ? "copy" : undefined,
            tone: copied ? "success" : "danger",
          }),
        )
      }
      testID="profile-build"
      style={({ pressed, hovered }) => [
        styles.buildFooter,
        (pressed || hovered) && styles.textActionHover,
      ]}
    >
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  textActionHover: { opacity: 0.7 },
  buildFooter: {
    alignSelf: "center",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: tokens.space.lg,
  },
  // A group is a small section label + ruled rows. Rows are tight; groups are
  // separated by the page's body gap.
  group: { gap: tokens.space.xs },
  sectionLabel: { ...sectionLabelType(), color: tokens.text.secondary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 48,
    marginHorizontal: -tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  rowHover: { backgroundColor: tokens.bg.surface },
  rowText: { flex: 1, minWidth: 0 },
  rowValue: { flexShrink: 1, textAlign: "right" },
});

const dangerStyles = StyleSheet.create({
  section: { gap: tokens.space.sm },
  actionRow: { flexDirection: "row" },
  consequence: { flexDirection: "row", gap: tokens.space.sm },
  consequenceText: { flex: 1, minWidth: 0 },
  confirmCard: {
    gap: tokens.space.sm,
    padding: tokens.space.lg,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.status.danger,
    backgroundColor: tokens.bg.surface,
  },
  confirmActions: {
    flexDirection: "row",
    gap: tokens.space.sm,
    flexWrap: "wrap",
    marginTop: tokens.space.xs,
  },
});
