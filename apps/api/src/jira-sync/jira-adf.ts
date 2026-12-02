function escapeText(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*_{}[\]()#+.!|~=-]/g, (character) => "\\" + character);
}

function delimiter(text: string, character: "`" | "~", minimum: number) {
  const runs = character === "`" ? text.match(/`+/g) : text.match(/~+/g);
  return character.repeat(
    Math.max(minimum, ...(runs ?? []).map((run) => run.length + 1)),
  );
}

function styledText(text: string, value: unknown) {
  const marks = new Set(
    Array.isArray(value) ? value.map((mark) => mark?.type) : [],
  );
  if (marks.has("code")) {
    const fence = delimiter(text, "`", 1);
    return fence + " " + text.replaceAll("<", "&lt;") + " " + fence;
  }
  let markdown = escapeText(text);
  const trimmed = markdown.trim();
  if (!trimmed) return markdown;
  let styled = trimmed;
  if (marks.has("strong")) styled = "**" + styled + "**";
  if (marks.has("em")) styled = "_" + styled + "_";
  if (marks.has("strike")) styled = "~~" + styled + "~~";
  markdown = markdown.replace(trimmed, () => styled);
  return markdown;
}

export function jiraAdfToMarkdown(document: unknown): string | null {
  if (!document || typeof document !== "object") return null;
  const root = document as Record<string, unknown>;
  if (root.type !== "doc" || root.version !== 1 || !Array.isArray(root.content))
    return null;
  let remaining = 2_000;
  let exceedsLimit = false;
  function render(value: unknown, depth: number): string {
    if (--remaining < 0 || depth > 24) {
      exceedsLimit = true;
      return "";
    }
    if (!value || typeof value !== "object") return "";
    const node = value as Record<string, unknown>;
    if (node.type === "text" && typeof node.text === "string") {
      if (node.text.length > 32_000) {
        exceedsLimit = true;
        return "";
      }
      return styledText(node.text, node.marks);
    }
    if (node.type === "hardBreak") return "\\\n";
    if (node.type === "mention") return "[Jira mention]";
    if (node.type === "media" || node.type === "mediaInline")
      return "[Jira attachment]";
    const children = Array.isArray(node.content) ? node.content : [];
    const lines: string[] = [];
    let size = 0;
    for (const child of children) {
      if (remaining <= 0 || size > 32_000 || exceedsLimit) {
        exceedsLimit = true;
        return "";
      }
      const line = render(child, depth + 1);
      size += line.length;
      lines.push(line);
    }
    switch (node.type) {
      case "paragraph":
        return lines.join("");
      case "heading": {
        const level = (node.attrs as { level?: unknown } | undefined)?.level;
        return typeof level === "number" &&
          Number.isInteger(level) &&
          level >= 1 &&
          level <= 6
          ? "#".repeat(level) + " " + lines.join("")
          : lines.join("");
      }
      case "codeBlock": {
        const code = children
          .map((child) => (typeof child?.text === "string" ? child.text : ""))
          .join("");
        const fence = delimiter(code, "~", 3);
        return fence + "\n" + code.replaceAll("<", "&lt;") + "\n" + fence;
      }
      case "blockquote":
        return lines
          .join("\n\n")
          .split("\n")
          .map((line) => "> " + line)
          .join("\n");
      case "bulletList":
      case "orderedList": {
        const order = (node.attrs as { order?: unknown } | undefined)?.order;
        const start =
          typeof order === "number" &&
          Number.isInteger(order) &&
          order >= 0 &&
          order < 1e8
            ? order
            : 1;
        return lines
          .map((line, index) => {
            const prefix =
              node.type === "bulletList" ? "- " : start + index + ". ";
            return (
              prefix + line.replaceAll("\n", "\n" + " ".repeat(prefix.length))
            );
          })
          .join("\n");
      }
      case "listItem":
        return lines.join("\n\n");
      case "rule":
        return "---";
      case "doc":
        return lines.join("\n\n");
      default:
        return lines.join("\n\n") || "[Unsupported Jira content]";
    }
  }
  const markdown = render(root, 0).trim();
  return markdown.length <= 32_000 && !exceedsLimit ? markdown : null;
}
