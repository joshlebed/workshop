import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@workshop/api-client/api";
import type {
  DeskAction,
  DeskThread,
  InboxFilter,
  QueuePage,
  TaskGroup,
  TaskSelection,
} from "@workshop/shared/feedbackDesk";
import { useEffect, useState } from "react";
import { adminFeedbackQueryKey } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";

export type Place = { kind: "thread"; id: string } | { kind: "link"; ids: string[] };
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

export function useInbox(filter: InboxFilter = "open", q = "", enabled = true, task?: string) {
  const { token } = useAuth();
  return useInfiniteQuery({
    queryKey: [...adminFeedbackQueryKey, "desk", filter, q, task],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ filter, q });
      if (task) query.set("task", task);
      if (pageParam) query.set("after", pageParam);
      return apiRequest<QueuePage>({ method: "GET", token, path: `${desk}?${query.toString()}` });
    },
    initialPageParam: "",
    getNextPageParam: (last) => last.next,
    enabled: !!token && enabled,
    refetchInterval: 60_000,
  });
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
export function useSelection(ids: string[]) {
  const { token } = useAuth();
  return useQuery({
    queryKey: [...adminFeedbackQueryKey, "selection", ids],
    queryFn: () =>
      apiRequest<TaskSelection>({
        method: "GET",
        token,
        path: `${desk}/selection?ids=${ids.join(",")}`,
      }),
  });
}
export function useAction() {
  const { token } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: DeskAction) =>
      apiRequest<{ id: string; notified?: number }>({ token, path: desk, method: "POST", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: adminFeedbackQueryKey }),
  });
}

export function useTaskGroups(q: string) {
  const { token } = useAuth();
  return useQuery({
    queryKey: [...adminFeedbackQueryKey, "tasks", q],
    queryFn: () =>
      apiRequest<TaskGroup[]>({
        token,
        method: "GET",
        path: `${desk}/tasks?q=${encodeURIComponent(q)}`,
      }),
  });
}
