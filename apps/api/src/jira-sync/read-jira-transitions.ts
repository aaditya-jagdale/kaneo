import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";

const transitions = z.object({
  transitions: z
    .array(
      z.object({
        id: z.string().regex(/^[1-9]\d{0,19}$/),
        to: z.object({ id: z.string() }),
        isAvailable: z.boolean().optional(),
        hasScreen: z.boolean().optional(),
        fields: z
          .record(
            z.string(),
            z.object({
              required: z.boolean(),
              hasDefaultValue: z.boolean().optional(),
            }),
          )
          .optional(),
      }),
    )
    .max(500),
});

export async function readJiraTransitions(input: {
  cloudId: string;
  issueId: string;
  accessToken: string;
}) {
  const response = await withoutOutboundTelemetry(() =>
    fetch(
      "https://api.atlassian.com/ex/jira/" +
        encodeURIComponent(input.cloudId) +
        "/rest/api/3/issue/" +
        encodeURIComponent(input.issueId) +
        "/transitions?expand=transitions.fields",
      {
        headers: {
          Authorization: "Bearer " + input.accessToken,
          Accept: "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    ),
  );
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if ([401, 403, 404].includes(response.status)) return [];
    throw new Error("Jira transitions are unavailable");
  }
  const options = transitions.parse(
    await readBoundedJson(response, 512 * 1024),
  );
  return options.transitions;
}
