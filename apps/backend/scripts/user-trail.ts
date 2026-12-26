/**
 * What a user did after signing up — read-only (lib/userTrail.ts).
 *
 *   DATABASE_URL="$(scripts/db-url.sh readonly)" \
 *     pnpm --filter @workshop/backend run ops:user-trail <user id | email> [--hours=48] [--no-logs]
 *   … run ops:user-trail --stalled [--days=14] [--no-logs]
 *
 * One user: their database writes and (unless --no-logs) every API request
 * from the CloudWatch request log, timed from signup, for the first --hours.
 * --stalled: the same for every account from the last --days (at least a day
 * old) that missed first friend, first game or first score in its first 24h.
 * Lines marked ● are database rows; the rest are requests. The request log
 * needs AWS credentials that can run Logs Insights on the API's log group.
 *
 * The output names real users. Keep it out of the repo, PRs and public logs.
 */

import { opsRead } from "../src/db/opsRead.js";
import * as trail from "../src/lib/userTrail.js";

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const withLogs = !args.includes("--no-logs");
const hours = Number(flag("hours") ?? 48);

process.env.AWS_REGION ??= "us-east-1";

async function print(user: Awaited<ReturnType<typeof trail.findTrailUser>> & object) {
  const from = new Date(user.createdAt.getTime() - 60_000);
  const to = new Date(user.createdAt.getTime() + hours * 3_600_000);
  const events = await opsRead((db) => trail.loadDbTrail(user.id, from, to, db));
  let note = `first ${hours}h${withLogs ? "" : " · database only"}`;
  if (withLogs) {
    try {
      events.push(...(await trail.loadLogTrail(user.id, from, to)));
    } catch (error) {
      note += ` · request log unavailable (${error instanceof Error ? error.message : error})`;
    }
  }
  console.log(`${trail.renderTrail(user, events, note)}\n`);
}

if (args.includes("--stalled")) {
  const days = Number(flag("days") ?? 14);
  const users = await opsRead((db) => trail.findStalledSignups(days, new Date(), db));
  console.log(`${users.length} signups in the last ${days} days missed a day-1 milestone\n`);
  for (const user of users) await print(user);
} else {
  const target = args.find((a) => !a.startsWith("--"));
  if (!target) {
    console.error("usage: ops:user-trail <user id | email> | --stalled [--days=14]");
    process.exit(1);
  }
  const user = await opsRead((db) => trail.findTrailUser(target, db));
  if (!user) {
    console.error(`no user ${target}`);
    process.exit(1);
  }
  await print(user);
}
process.exit(0);
