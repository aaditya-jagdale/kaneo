import { HTTPException } from "hono/http-exception";
import type { PoolClient } from "pg";
import { getDatabasePool } from "../database";
import {
  releaseSessionLock,
  reserveSessionLock,
} from "../database/session-lock-budget";

export async function withJiraRefreshLock<T>(
  accountId: string,
  run: () => Promise<T>,
) {
  const busy = () =>
    new HTTPException(503, { message: "Jira credentials are being refreshed" });
  if (!reserveSessionLock()) throw busy();
  const key = "jira-refresh:" + accountId;
  let client: PoolClient | undefined;
  let locked = false;
  try {
    client = await getDatabasePool().connect();
    const { rows } = await client.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired",
      [key],
    );
    locked = rows[0]?.acquired === true;
    if (!locked) throw busy();
    return await run();
  } finally {
    if (client) {
      let releaseError: Error | undefined;
      try {
        if (locked)
          await client.query(
            "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
            [key],
          );
      } catch {
        releaseError = new Error("Jira refresh lock release failed");
      }
      client.release(releaseError);
    }
    releaseSessionLock();
  }
}
