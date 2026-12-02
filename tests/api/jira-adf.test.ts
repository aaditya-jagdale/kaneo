import { expect, it } from "vite-plus/test";
import { jiraAdfToMarkdown } from "../../apps/api/src/jira-sync/jira-adf";
import { markdownToJiraAdf } from "../../apps/api/src/jira-sync/markdown-to-adf";

it("preserves supported formatting while removing active mentions and media", () => {
  const markdown = [
    "## Bold **title**",
    "",
    "- Example `code`",
    '- <kaneo-mention id="secret-id" label="Ada"></kaneo-mention>',
    "",
    "![image](https://private.example/asset)",
    "",
    '<kaneo-attachment url="https://private.example/report" />',
  ].join("\n");
  const document = markdownToJiraAdf(markdown);
  const json = JSON.stringify(document);
  expect(json).not.toContain("secret-id");
  expect(json).not.toContain("private.example");
  expect(jiraAdfToMarkdown(document)).toMatch(/## Bold \*\*title\*\*/);
  expect(jiraAdfToMarkdown(document)).toContain("- Example ` code `");
  const external = {
    type: "doc",
    version: 1,
    content: [
      {
        type: "undefinedBlock",
        content: [
          { type: "text", text: '<kaneo-mention id="secret">' },
          {
            type: "mediaInline",
            attrs: { url: "https://private.example/asset" },
          },
        ],
      },
    ],
  };
  expect(jiraAdfToMarkdown(external)).toContain("&lt;kaneo");
  expect(jiraAdfToMarkdown(external)).not.toContain("<kaneo-mention");
  expect(jiraAdfToMarkdown(external)).not.toContain("private.example");
});
