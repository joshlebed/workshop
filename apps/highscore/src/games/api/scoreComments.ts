import { apiRequestParsed } from "@workshop/api-client/api";
import { type ScoreCommentsPage, scoreCommentsPageSchema } from "@workshop/shared/scoreComments";
import { z } from "zod";

export function commentApi(gameId: string, periodKey: string, ownerId: string, token: string) {
  const path = `/v1/games/${gameId}/scores/${encodeURIComponent(periodKey)}/${ownerId}/comments`;
  const schema = z.object({ ok: z.literal(true) });
  return {
    read: (before: ScoreCommentsPage["older"]) =>
      apiRequestParsed({
        method: "GET",
        token,
        path: before ? `${path}?at=${encodeURIComponent(before.at)}&id=${before.id}` : path,
        schema: scoreCommentsPageSchema,
      }),
    send: (body: { body: string; spoiler: boolean; requestId: string; shared: boolean }) =>
      apiRequestParsed({ method: "POST", token, path, body, schema }),
    remove: (id: string) =>
      apiRequestParsed({ method: "DELETE", token, path: `${path}/${id}`, schema }),
  };
}
