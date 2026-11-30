import { afterEach, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createInstanceAdmin } from "./helpers/admin/create-instance-admin";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createRestrictedWorkspace } from "./helpers/project-access/create-restricted-workspace";
import { projectAccessApi } from "./helpers/project-access/project-access-api";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("imports every directory page directly, limits project access, and preserves existing members on retry", async () => {
  await resetTestDatabase();
  const { workspace, owner, alpha, beta } = await createRestrictedWorkspace();
  const admin = await createInstanceAdmin();
  await db.insert(schema.userTable).values({
    name: "Unverified local account",
    email: "unverified@example.com",
  });

  await db.insert(schema.invitationTable).values({
    workspaceId: workspace.id,
    email: "alpha@example.com",
    role: "admin",
    expiresAt: new Date(Date.now() + 60_000),
    inviterId: owner.id,
  });

  vi.stubEnv("ENTRA_TENANT_ID", "test-tenant");
  vi.stubEnv("ENTRA_CLIENT_ID", "test-client");
  vi.stubEnv("ENTRA_CLIENT_SECRET", "test-secret");
  const next = "https://graph.microsoft.com/v1.0/users?$skiptoken=next";
  let newDirectoryUser = false;
  const graph = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "login.microsoftonline.com") {
        const form = init?.body;
        if (!(form instanceof URLSearchParams))
          throw new Error("Expected a token request form");
        expect(form.get("grant_type")).toBe("client_credentials");
        return Response.json({ access_token: "directory-token" });
      }
      expect(url.origin + url.pathname).toBe(
        "https://graph.microsoft.com/v1.0/users",
      );
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer directory-token",
      );
      return Response.json(
        url.href === next
          ? {
              value: [
                {
                  id: "beta",
                  displayName: "New Beta",
                  userPrincipalName: "beta@example.com",
                },
                { id: "unverified", mail: "unverified@example.com" },
              ],
            }
          : {
              value: [
                {
                  id: "alpha",
                  displayName: "New Alpha",
                  mail: "ALPHA@example.com",
                },
                { id: "owner", mail: owner.email },
                ...(newDirectoryUser
                  ? [{ id: "all-projects", mail: "all-projects@example.com" }]
                  : []),
              ],
              "@odata.nextLink": next,
            },
      );
    });

  const path = `/workspace/${workspace.id}/members`;
  const selected = { projectAccess: "selected", projectIds: [alpha.id] };
  mockAuthenticatedSession(owner);
  expect(
    (
      await projectAccessApi()(`${path}/import-entra`, {
        method: "POST",
        body: selected,
      })
    ).status,
  ).toBe(403);
  expect(graph).not.toHaveBeenCalled();

  mockAuthenticatedSession(admin);
  const request = projectAccessApi();
  const imported = await request(`${path}/import-entra`, {
    method: "POST",
    body: selected,
  });
  expect(imported.status).toBe(200);
  expect(await imported.json()).toEqual({ added: 2, skipped: 1 });

  newDirectoryUser = true;
  const retry = await request(`${path}/import-entra`, {
    method: "POST",
    body: { projectAccess: "all" },
  });
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual({ added: 1, skipped: 1 });

  const alphaMembers = await request(`${path}?projectId=${alpha.id}`);
  const betaMembers = await request(`${path}?projectId=${beta.id}`);
  expect(await alphaMembers.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: "New Alpha",
        email: "alpha@example.com",
        role: "member",
      }),
      expect.objectContaining({
        name: "New Beta",
        email: "beta@example.com",
        role: "member",
      }),
      expect.objectContaining({ email: owner.email, role: "owner" }),
    ]),
  );
  const betaList = await betaMembers.json();
  expect(betaList).toContainEqual(
    expect.objectContaining({
      email: "all-projects@example.com",
      role: "member",
    }),
  );
  expect(betaList).not.toContainEqual(
    expect.objectContaining({ email: "alpha@example.com" }),
  );
  const members = await request(path);
  expect(await members.json()).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ email: "unverified@example.com" }),
    ]),
  );
  expect(await db.select().from(schema.invitationTable)).toEqual([
    expect.objectContaining({ email: "alpha@example.com", status: "canceled" }),
  ]);
});
