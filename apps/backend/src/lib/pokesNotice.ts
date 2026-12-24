// Who is told, once, that pokes and challenges no longer need notifications
// (HighScore's Games home notice, Dec 2026). The audience is the accounts the
// old rule could have stopped: on HighScore for iOS before the change, with no
// push device registered. The app adds the device's own read-only permission
// check and shows nothing unless this says yes. Remove with the notice, once
// the people it was written for have had time to see it (owner: operator).

import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import { sql } from "drizzle-orm";
import { executeRows, type SqlExecutor } from "./sql.js";

/**
 * Fixed, never "N days ago": an account qualifies only with a HighScore iOS
 * activity day strictly before this UTC day, so one that first opens the app
 * on or after it never ages into the audience.
 */
export const POKES_NOTICE_CUTOFF_DAY = "2026-12-24";

/**
 * One read, made only by `GET /v1/me/pokes-notice`. Activity days are never
 * written for an impersonated request (`middleware/request-log.ts`), so an
 * admin looking at an account cannot put it in the audience. Any stored value
 * under the flag key is the dismissal; nothing else writes that key.
 */
export async function pokesNoticeDue(db: SqlExecutor, userId: string): Promise<boolean> {
  const [row] = await executeRows<{ show: boolean }>(
    db,
    sql`
      select (
        exists (
          select 1 from user_activity_days a
          where a.user_id = ${userId}::uuid
            and a.client = 'highscore'
            and a.platform = 'ios'
            and a.day < ${POKES_NOTICE_CUTOFF_DAY}::date
        )
        and not exists (select 1 from push_tokens t where t.user_id = ${userId}::uuid)
        and not exists (
          select 1 from user_flags f
          where f.user_id = ${userId}::uuid and f.key = ${USER_FLAG_KEYS.pokesNotice}
        )
      ) as show
    `,
  );
  return row?.show === true;
}
