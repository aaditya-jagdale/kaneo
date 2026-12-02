import { marked, type MarkedToken, type Token } from "marked";

type AdfNode = {
  type: string;
  text?: string;
  attrs?: Record<string, string | number>;
  marks?: { type: string }[];
  content?: AdfNode[];
};

function htmlPlaceholder(raw: string) {
  if (/^<kaneo-mention\b/i.test(raw)) return "[Mention]";
  if (/^<kaneo-attachment\b/i.test(raw)) return "[Attachment]";
  return "";
}

function textNode(text: string, marks: AdfNode["marks"] = []): AdfNode[] {
  return text ? [{ type: "text", text, ...(marks.length && { marks }) }] : [];
}

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
};

export function markdownToJiraAdf(markdown: string | null) {
  if (!markdown?.trim()) return null;
  if (markdown.length > 32_000)
    throw new Error("Jira description exceeds the sync limit");
  let remaining = 2_000;

  function count(depth: number) {
    if (--remaining < 0 || depth > 24)
      throw new Error("Jira description is too complex");
  }

  function inline(
    tokens: Token[],
    depth: number,
    marks: NonNullable<AdfNode["marks"]> = [],
  ): AdfNode[] {
    return tokens.flatMap((raw): AdfNode[] => {
      count(depth);
      const token = raw as MarkedToken;
      switch (token.type) {
        case "strong":
        case "em":
        case "del":
          return inline(token.tokens, depth + 1, [
            ...marks,
            { type: token.type === "del" ? "strike" : token.type },
          ]);
        case "codespan":
          return textNode(token.text, [{ type: "code" }]);
        case "br":
          return [{ type: "hardBreak" }];
        case "link":
          return inline(token.tokens, depth + 1, marks);
        case "image":
          return textNode("[Image]", marks);
        case "html":
          return textNode(htmlPlaceholder(token.raw), marks);
        case "text":
        case "escape":
          return textNode(
            token.text
              .replace(
                /&(amp|lt|gt|quot|#39);/g,
                (_, entity) => entities[entity] ?? "",
              )
              .replaceAll("\n", " "),
            marks,
          );
        default:
          return [];
      }
    });
  }

  function blocks(tokens: Token[], depth: number): AdfNode[] {
    return tokens.flatMap((raw): AdfNode[] => {
      count(depth);
      const token = raw as MarkedToken;
      switch (token.type) {
        case "paragraph":
        case "text":
          return [
            {
              type: "paragraph",
              content: token.tokens
                ? inline(token.tokens, depth + 1)
                : textNode(token.text),
            },
          ];
        case "heading":
          return [
            {
              type: "heading",
              attrs: { level: token.depth },
              content: inline(token.tokens, depth + 1),
            },
          ];
        case "blockquote":
          return [
            { type: "blockquote", content: blocks(token.tokens, depth + 1) },
          ];
        case "code":
          return [{ type: "codeBlock", content: textNode(token.text) }];
        case "list":
          return [
            {
              type: token.ordered ? "orderedList" : "bulletList",
              ...(token.ordered &&
                typeof token.start === "number" && {
                  attrs: { order: token.start },
                }),
              content: token.items.map((item) => ({
                type: "listItem",
                content: blocks(item.tokens, depth + 1),
              })),
            },
          ];
        case "hr":
          return [{ type: "rule" }];
        case "html":
          return [
            {
              type: "paragraph",
              content: textNode(htmlPlaceholder(token.raw) || "[HTML]"),
            },
          ];
        case "table":
          return [token.header, ...token.rows].map((row) => ({
            type: "paragraph",
            content: row.flatMap((cell, index) => [
              ...textNode(index ? " | " : ""),
              ...inline(cell.tokens, depth + 1),
            ]),
          }));
        default:
          return [];
      }
    });
  }

  const content = blocks(marked.lexer(markdown), 0);
  return { type: "doc", version: 1, content };
}
