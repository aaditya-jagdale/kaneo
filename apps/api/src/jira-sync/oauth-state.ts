import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import db, { schema } from "../database";

const verification = schema.verificationTable;
type Scope = {
  workspaceId: string;
  userId: string;
  callbackUrl: string;
  siteUrl?: string;
};
const stateLifetime = 10 * 60_000;

function digest(parts: readonly string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function stateId({ workspaceId, userId }: Scope) {
  return "jira-oauth:" + digest([workspaceId, userId]);
}

export async function createJiraOAuthState(scope: Scope) {
  const state = randomBytes(32).toString("base64url");
  const id = stateId(scope);
  const value = digest([state, scope.callbackUrl, scope.siteUrl ?? ""]);
  const expiresAt = sql`(clock_timestamp() AT TIME ZONE 'utc') + ${stateLifetime} * interval '1 millisecond'`;
  await db
    .insert(verification)
    .values({ id, identifier: id, value, expiresAt })
    .onConflictDoUpdate({ target: verification.id, set: { value, expiresAt } });
  return state;
}

export async function consumeJiraOAuthState(scope: Scope, state: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) return false;
  const id = stateId(scope);
  const [consumed] = await db
    .delete(verification)
    .where(
      and(
        eq(verification.id, id),
        eq(verification.identifier, id),
        eq(
          verification.value,
          digest([state, scope.callbackUrl, scope.siteUrl ?? ""]),
        ),
        gt(verification.expiresAt, sql`(clock_timestamp() AT TIME ZONE 'utc')`),
      ),
    )
    .returning({ id: verification.id });
  return consumed !== undefined;
}
