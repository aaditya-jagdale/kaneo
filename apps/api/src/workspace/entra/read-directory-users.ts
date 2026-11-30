import { HTTPException } from "hono/http-exception";
import { z } from "zod";

const graphUsersUrl = "https://graph.microsoft.com/v1.0/users";
const emailAddress = z.email().max(254);
const tokenSchema = z.object({ access_token: z.string().min(1) });
const pageSchema = z.object({
  value: z.array(
    z.object({
      id: z.string(),
      displayName: z.string().nullish(),
      mail: z.string().nullish(),
      userPrincipalName: z.string().nullish(),
    }),
  ),
  "@odata.nextLink": z.url().optional(),
});

function graphError() {
  return new HTTPException(502, {
    message:
      "Could not read the Microsoft Entra directory. Check the application credentials and Microsoft Graph permissions.",
  });
}

async function readJson(url: string, options: RequestInit) {
  const response = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw graphError();
  return response.json();
}

export async function readDirectoryUsers() {
  const tenantId = process.env.ENTRA_TENANT_ID?.trim();
  const clientId = process.env.ENTRA_CLIENT_ID?.trim();
  const clientSecret = process.env.ENTRA_CLIENT_SECRET;
  if (!tenantId || !clientId || !clientSecret) {
    throw new HTTPException(503, {
      message:
        "Microsoft Entra member import is not configured on this instance.",
    });
  }

  try {
    const { access_token: token } = tokenSchema.parse(
      await readJson(
        `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
        {
          method: "POST",
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: "client_credentials",
            scope: "https://graph.microsoft.com/.default",
          }),
        },
      ),
    );
    const users = new Map<string, { email: string; name: string }>();
    const seenIds = new Set<string>();
    const visited = new Set<string>();
    let skipped = 0;
    let nextUrl: string | undefined =
      `${graphUsersUrl}?$select=id,displayName,mail,userPrincipalName&$top=999`;

    while (nextUrl) {
      const url = new URL(nextUrl);
      if (
        `${url.origin}${url.pathname}` !== graphUsersUrl ||
        visited.has(url.href)
      ) {
        throw graphError();
      }
      visited.add(url.href);

      const page = pageSchema.parse(
        await readJson(url.href, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      for (const user of page.value) {
        if (seenIds.has(user.id)) continue;
        seenIds.add(user.id);
        const upn = user.userPrincipalName?.trim().toLowerCase();
        const email = [
          user.mail?.trim().toLowerCase(),
          upn?.includes("#ext#") ? undefined : upn,
        ].find(
          (value): value is string => emailAddress.safeParse(value).success,
        );
        if (!email || users.has(email)) {
          skipped++;
          continue;
        }
        users.set(email, { email, name: user.displayName?.trim() || email });
      }
      nextUrl = page["@odata.nextLink"];
    }

    return { users: [...users.values()], skipped };
  } catch {
    // Provider errors can contain credentials or directory data.
    throw graphError();
  }
}
