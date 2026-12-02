import { and, eq, inArray, ne } from "drizzle-orm";
import db, { schema } from "../database";
import { ApiError } from "../errors/api-error";

const owner = schema.projectIssueProviderTable;
const integration = schema.integrationTable;
type Provider = typeof owner.$inferInsert.provider;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function reserveIssueProvider(
  tx: Transaction,
  projectId: string,
  provider: Provider,
) {
  const [reserved] = await tx
    .insert(owner)
    .values({ projectId, provider })
    .onConflictDoUpdate({
      target: owner.projectId,
      set: { provider },
      setWhere: eq(owner.provider, provider),
    })
    .returning({ projectId: owner.projectId });
  if (!reserved) throw conflict();

  await assertIssueProviderAvailable(tx, projectId, provider);
}

const conflict = () =>
  new ApiError(409, {
    code: "ISSUE_PROVIDER_CONFLICT",
    message:
      "This project already has another issue provider. Disconnect it before connecting this provider.",
  });

export async function assertIssueProviderAvailable(
  tx: Pick<Transaction, "select">,
  projectId: string,
  provider: Provider,
) {
  const [other] = await tx
    .select({ provider: owner.provider })
    .from(owner)
    .where(and(eq(owner.projectId, projectId), ne(owner.provider, provider)));
  if (other) throw conflict();
  // Existing multi-provider projects have no owner until their conflict is resolved.
  const [legacyConflict] = await tx
    .select({ id: integration.id })
    .from(integration)
    .where(
      and(
        eq(integration.projectId, projectId),
        eq(integration.isActive, true),
        inArray(integration.type, ["github", "gitlab", "gitea"]),
        ne(integration.type, provider),
      ),
    )
    .limit(1);
  if (legacyConflict) throw conflict();
}

export async function releaseIssueProvider(
  tx: Transaction,
  projectId: string,
  provider: Provider,
) {
  await tx
    .delete(owner)
    .where(and(eq(owner.projectId, projectId), eq(owner.provider, provider)));
}
