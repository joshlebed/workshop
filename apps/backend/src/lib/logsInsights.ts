// One CloudWatch Logs Insights query over the API's own log group: StartQuery,
// then poll GetQueryResults until it completes. Used by the request rollup job
// and the daily digest's log counts. The Lambda's role may query only this
// group (infra/request_rollups.tf).

import {
  CloudWatchLogsClient,
  GetQueryResultsCommand,
  StartQueryCommand,
} from "@aws-sdk/client-cloudwatch-logs";

const LOG_GROUP = process.env.REQUEST_LOG_GROUP ?? "/aws/lambda/workshop-prod-api";
const POLL_MS = 400;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Each result row as a field → value map. Throws on failure or timeout. */
export async function runLogsInsightsQuery(args: {
  queryString: string;
  start: Date;
  end: Date;
  timeoutMs: number;
}): Promise<Record<string, string>[]> {
  const client = new CloudWatchLogsClient({});
  const started = await client.send(
    new StartQueryCommand({
      logGroupName: LOG_GROUP,
      startTime: Math.floor(args.start.getTime() / 1000),
      endTime: Math.floor(args.end.getTime() / 1000),
      queryString: args.queryString,
    }),
  );
  const queryId = started.queryId;
  if (!queryId) throw new Error("StartQuery returned no queryId");
  const deadline = Date.now() + args.timeoutMs;
  for (;;) {
    const res = await client.send(new GetQueryResultsCommand({ queryId }));
    if (res.status === "Complete") {
      return (res.results ?? []).map((fields) =>
        Object.fromEntries(fields.map((f) => [f.field ?? "", f.value ?? ""])),
      );
    }
    if (res.status === "Failed" || res.status === "Cancelled" || res.status === "Timeout") {
      throw new Error(`Logs Insights query ${res.status}`);
    }
    if (Date.now() > deadline) throw new Error("Logs Insights query timed out");
    await sleep(POLL_MS);
  }
}
