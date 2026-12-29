import { parseDay } from "../public/lib/markdown.js";
import { conflict } from "./errors.js";

/**
 * Finds the task a client is talking about by its text. The line number only breaks ties between
 * identical tasks, so an edit still lands after somebody else has added or removed lines above.
 */
export function findTask(markdown, { task: text, line }) {
  const matches = parseDay(markdown).filter((item) => item.kind === "task" && item.text === text);
  const match = matches.length > 1 ? matches.find((item) => item.line === line) : matches[0];
  if (match) return match;
  throw conflict(
    matches.length
      ? `There are ${matches.length} tasks "${text}" on this day. Pass "line" to choose one.`
      : `There is no task "${text}" on this day. It may have been changed; read the day again.`,
  );
}

/** New items go below the last one, so notes at the end of the day stay at the end. */
export function appendBlocks(markdown, blocks) {
  if (!blocks.length) return markdown;
  if (!markdown.trim()) return blocks.join("\n");
  const lines = markdown.split("\n");
  const last = parseDay(markdown).findLast((item) => item.indent === 0);
  if (!last) return `${markdown.trimEnd()}\n\n${blocks.join("\n")}`;
  lines.splice(last.end, 0, ...blocks);
  return lines.join("\n");
}

/** Removes items together with everything indented under them. */
export function cutBlocks(markdown, items) {
  const lines = markdown.split("\n");
  const blocks = items.map((item) => blockOf(lines, item));
  for (const item of items.toReversed()) lines.splice(item.line, item.end - item.line);
  return { rest: lines.join("\n"), blocks };
}

export function copyBlock(markdown, item) {
  return blockOf(markdown.split("\n"), item);
}

function blockOf(lines, item) {
  return lines
    .slice(item.line, item.end)
    .map((line) => line.slice(item.indent))
    .join("\n");
}

/** Rewrites a task's own line, or the first line of a block cut out of a document. */
export function rewriteTask(markdown, line, { done, text }) {
  const lines = markdown.split("\n");
  lines[line] = lines[line].replace(
    /^(\s*[-*+] \[)([ xX])(\]\s+)(.*)$/,
    (_, open, mark, close, old) =>
      open + (done === undefined ? mark : done ? "x" : " ") + close + (text ?? old),
  );
  return lines.join("\n");
}
