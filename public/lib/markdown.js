/**
 * Reads tasks and events out of a day's Markdown. The document is the only source of truth, so
 * nothing here throws: a line that is neither a task nor an event is simply a note.
 *
 *   - [ ] !! 14:00-15:30 Write the report    task: priority 2, planned for 14:00
 *   - [ ] Reply to Dana ~15m                 task: not planned yet, takes 15 minutes
 *   - 10:00-11:30 Algorithms, room 204       event
 */

const TASK = /^(\s*)[-*+] \[([ xX])\]\s+(.*\S)\s*$/;
const EVENT = /^(?:[-*+] +)?(\d{1,2}:\d{2}.*\S)\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

const PRIORITY = /^(!{1,2})\s+(?=\S)/;
const TIME = /^(\d{1,2}):(\d{2})(?:\s*[-–—]\s*(\d{1,2}):(\d{2}))?\s+(?=\S)/;
// "~45m", "~3h" or "~1h30m", with Latin or Cyrillic letters ("~45м", "~2ч").
const ESTIMATE = /(^|\s)~(?:(\d{1,2})[hч](?:(\d{1,2})[mм])?|(\d{1,3})[mм])(?=\s|$)/i;

/** Splits "!! 14:00-15:30 Title ~90m" into its parts. Times are minutes since midnight. */
export function parseText(text) {
  let rest = text;
  const priority = rest.match(PRIORITY)?.[1].length ?? 0;
  if (priority) rest = rest.replace(PRIORITY, "");

  let start = null;
  let finish = null;
  const time = rest.match(TIME);
  if (time) {
    const from = toMinutes(time[1], time[2]);
    const to = time[3] === undefined ? null : toMinutes(time[3], time[4]);
    if (from !== undefined && to !== undefined) {
      start = from;
      finish = to;
      rest = rest.slice(time[0].length);
    }
  }

  const [, , hours = 0, minutes = 0, alone = 0] = rest.match(ESTIMATE) ?? [];
  const estimate = Number(hours) * 60 + Number(minutes) + Number(alone) || null;
  const title = estimate ? rest.replace(ESTIMATE, "").trim() : rest;
  return title
    ? { priority, start, finish, estimate, title }
    : { priority: 0, start: null, finish: null, estimate: null, title: text };
}

function toMinutes(hours, minutes) {
  return hours < 24 && minutes < 60 ? hours * 60 + Number(minutes) : undefined;
}

export function formatMinutes(minutes) {
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  return `${hours}:${String(minutes % 60).padStart(2, "0")}`;
}

function composeText({ priority, start, finish, estimate, title }) {
  const parts = [];
  if (priority) parts.push("!".repeat(priority));
  if (start !== null) {
    parts.push(formatMinutes(start) + (finish === null ? "" : `-${formatMinutes(finish)}`));
  }
  parts.push(title);
  if (estimate) parts.push(`~${estimate}m`);
  return parts.join(" ");
}

/** The slot replaces the estimate: "Essay ~90m" becomes "14:00-15:30 Essay". */
export function withSlot(text, start, finish) {
  return composeText({ ...parseText(text), start, finish, estimate: null });
}

/** "Essay" becomes "Essay (2/3)": one of the parts a long task was split into. */
export function withPart(text, part, parts) {
  const pieces = parseText(text);
  return composeText({ ...pieces, title: `${pieces.title} (${part}/${parts})` });
}

/** The reverse of withSlot: the length of the slot is kept as an estimate. */
export function withoutSlot(text) {
  const parts = parseText(text);
  if (parts.start === null) return text;
  const length = parts.finish > parts.start ? parts.finish - parts.start : null;
  return composeText({ ...parts, start: null, finish: null, estimate: parts.estimate ?? length });
}

/**
 * Tasks and events in document order. `line` is the item's own line; the lines up to `end` are
 * indented deeper and belong to it (subtasks, details).
 */
export function parseDay(markdown) {
  const lines = markdown.split("\n");
  const fenced = fencedLines(lines);
  const items = [];
  lines.forEach((raw, line) => {
    if (fenced.has(line)) return;
    const task = raw.match(TASK);
    const event = task ? null : raw.match(EVENT);
    const text = task?.[3] ?? event?.[1];
    if (!text) return;
    const parts = parseText(text);
    if (event && parts.start === null) return;
    items.push({
      kind: task ? "task" : "event",
      done: task ? task[2] !== " " : false,
      line,
      end: blockEnd(lines, line),
      indent: indentOf(raw),
      text,
      ...parts,
    });
  });
  return items;
}

function indentOf(line) {
  return line.length - line.trimStart().length;
}

function blockEnd(lines, start) {
  const indent = indentOf(lines[start]);
  let end = start + 1;
  while (end < lines.length && lines[end].trim() && indentOf(lines[end]) > indent) end++;
  return end;
}

/** An unclosed fence is treated as text; otherwise one stray ``` would hide the rest of the day. */
function fencedLines(lines) {
  const fenced = new Set();
  for (let open = 0; open < lines.length; open++) {
    const fence = lines[open].match(FENCE)?.[1];
    if (!fence) continue;
    const close = lines.findIndex((line, i) => i > open && line.trim().startsWith(fence));
    if (close === -1) continue;
    for (let line = open; line <= close; line++) fenced.add(line);
    open = close;
  }
  return fenced;
}

/** Indexes of the lines of `after` that `before` does not have, counting repeated lines. */
export function newLines(before, after) {
  const left = new Map();
  for (const line of before.split("\n")) left.set(line, (left.get(line) ?? 0) + 1);
  const added = new Set();
  after.split("\n").forEach((line, index) => {
    if (left.get(line) > 0) left.set(line, left.get(line) - 1);
    else added.add(index);
  });
  return added;
}
