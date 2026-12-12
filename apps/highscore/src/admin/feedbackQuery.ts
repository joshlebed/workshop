import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@workshop/api-client/api";
import type {
  DeskAction,
  DeskThread,
  Followup,
  InboxFilter,
  IssueDetails,
  IssuePage,
  QueuePage,
} from "@workshop/shared/feedbackDesk";
import { useEffect, useState } from "react";
import { adminFeedbackQueryKey } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";

export type Place =
  | { kind: "thread"; id: string; recipient?: Followup }
  | { kind: "issue"; id: string; review?: boolean }
  | { kind: "link"; ids: string[] };
export type Navigate = (place: Place) => void;
const desk = "/v1/admin/feedback-desk";

export function useSearch(text: string) {
  const [search, set] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => set(text.trim()), 220);
    return () => clearTimeout(timer);
  }, [text]);
  return search;
}

function useQueue<T extends QueuePage | IssuePage>(filter: string, q: string, enabled: boolean) {
  const { token } = useAuth();
  return useInfiniteQuery({
    queryKey: [...adminFeedbackQueryKey, "desk", filter, q],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ filter, q });
      if (pageParam) query.set("after", pageParam);
      return apiRequest<T>({ method: "GET", token, path: `${desk}?${query.toString()}` });
    },
    initialPageParam: "",
    getNextPageParam: (last) => last.next,
    enabled: !!token && enabled,
    refetchInterval: 60_000,
  });
}
export function useInbox(filter: InboxFilter = "open", q = "", enabled = true) {
  return useQueue<QueuePage>(filter, q, enabled);
}
export function useIssues(filter: "issues" | "followups", q: string, enabled = true) {
  return useQueue<IssuePage>(filter, q, enabled);
}
export function useThread(id: string) {
  const { token } = useAuth();
  return useQuery({
    queryKey: [...adminFeedbackQueryKey, "thread", id],
    queryFn: () =>
      apiRequest<DeskThread>({
        method: "GET",
        token,
        path: `${desk}/thread/${encodeURIComponent(id)}`,
      }),
  });
}
export function useIssue(id: string) {
  const { token } = useAuth();
  return useQuery({
    queryKey: [...adminFeedbackQueryKey, "issue", id],
    queryFn: () =>
      apiRequest<IssueDetails>({
        method: "GET",
        token,
        path: `${desk}/issue/${encodeURIComponent(id)}`,
      }),
  });
}
export function useAction() {
  const { token } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: DeskAction) =>
      apiRequest<{ id: string }>({ token, path: desk, method: "POST", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: adminFeedbackQueryKey }),
  });
}
