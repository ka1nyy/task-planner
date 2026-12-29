import { z } from "zod";
import { datesFrom, formatDate, isDate, mondayOf, shiftDate } from "../public/lib/dates.js";
import {
  formatMinutes,
  parseDay,
  parseText,
  withoutSlot,
  withPart,
  withSlot,
} from "../public/lib/markdown.js";
import {
  fillDay,
  findOverlaps,
  freeGaps,
  SHORTEST_PART,
  SPLIT_FROM,
} from "../public/lib/schedule.js";
import { appendBlocks, copyBlock, cutBlocks, findTask, rewriteTask } from "./edit.js";
import { conflict, invalid } from "./errors.js";
import { change, lastChange, readDocuments, undo } from "./store.js";

const INBOX = "inbox";
const CARRY_DAYS = 14;

const day = z.string().refine(isDate, "must be a real date, YYYY-MM-DD");
const dayOrInbox = z.union([z.literal(INBOX), day]);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "must be a time, HH:MM");
const itemText = z
  .string()
  .max(500)
  .regex(/^[^\r\n]*$/, "must be one line")
  .transform((text) => text.replace(/^\s*[-*+] (\[[ xX]\])?/, "").trim())
  .pipe(z.string().min(1));

const taskAddress = {
  date: dayOrInbox.describe('Day the task is on, or "inbox"'),
  task: z.string().describe("Exact text of the task, without the checkbox"),
  line: z.int().optional().describe("Line of the task; needed only if the text is not unique"),
};

/**
 * Everything the planner can do. The web page and MCP clients call the same commands, so neither
 * can do something the other cannot, and input is checked by one schema.
 */
export const commands = {
  get_plan: {
    description:
      'Read consecutive days and the inbox as Markdown. "- [ ] text" is a task, "- 10:00-11:00 text" is an event. In a task, "!" or "!!" in front is priority, "14:00-15:00" is its planned time and "~30m" its estimate. Also returns free time, overlaps and the last change. Call this before changing anything.',
    input: z.strictObject({
      from: day.optional().describe("First day; today by default"),
      days: z.int().min(1).max(14).default(1),
    }),
    readOnly: true,
    async run({ from, days }, { db, now, dayStart, dayEnd }) {
      const dates = datesFrom(from ?? now.date, days);
      const [documents, last] = await Promise.all([
        readDocuments(db, [...dates, INBOX]),
        lastChange(db),
      ]);
      return {
        today: now.date,
        now: formatMinutes(now.minutes),
        day_start: dayStart,
        day_end: dayEnd,
        days: dates.map((date) => {
          const { markdown, version } = documents.get(date);
          const items = parseDay(markdown);
          return {
            date,
            weekday: formatDate(date, { weekday: "long" }),
            version,
            markdown,
            free: freeGaps(items, toMinutes(dayStart), toMinutes(dayEnd)).map(formatSlot),
            overlaps: findOverlaps(items).map((pair) => pair.map((item) => item.text)),
          };
        }),
        inbox: { version: documents.get(INBOX).version, markdown: documents.get(INBOX).markdown },
        last_change: last && {
          id: last.id,
          actor: last.actor,
          summary: last.summary,
          created_at: last.created_at,
        },
      };
    },
  },

  add_items: {
    description:
      'Add tasks and events to a day, or tasks to the inbox. An event must start with a time: "10:00-11:30 Algorithms". Give a task an estimate ("Essay ~90m") so that plan_day can place it.',
    input: z.strictObject({
      date: dayOrInbox,
      tasks: z.array(itemText).max(50).default([]),
      events: z.array(itemText).max(50).default([]),
    }),
    async run({ date, tasks, events }, context) {
      if (!tasks.length && !events.length) throw invalid("Nothing to add.");
      if (events.length && date === INBOX) throw invalid("Events need a day; the inbox has none.");
      const untimed = events.find((event) => parseText(event).start === null);
      if (untimed)
        throw invalid(`The event "${untimed}" must start with a time, like 10:00-11:30.`);
      const blocks = [
        ...events.map((text) => `- ${text}`),
        ...tasks.map((text) => `- [ ] ${text}`),
      ];
      const added =
        blocks.length === 1 ? `"${[...events, ...tasks][0]}"` : `${blocks.length} items`;
      return apply(context, [date], (documents) => {
        documents.set(date, appendBlocks(documents.get(date), blocks));
        return `Added ${added} to ${dayName(date)}`;
      });
    },
  },

  update_task: {
    description:
      "Complete, reopen, reword or move one task. Subtasks and notes under it move with it. Moving to the inbox drops the planned time.",
    input: z.strictObject({
      ...taskAddress,
      done: z.boolean().optional(),
      text: itemText.optional().describe("New text, including priority, time and estimate"),
      move_to: dayOrInbox.optional(),
    }),
    async run({ date, done, text, move_to: target = date, ...address }, context) {
      return apply(context, [...new Set([date, target])], (documents) => {
        const source = documents.get(date);
        const task = findTask(source, address);
        const newText = target === INBOX ? withoutSlot(text ?? task.text) : text;
        if (target === date) {
          documents.set(date, rewriteTask(source, task.line, { done, text: newText }));
        } else {
          const { rest, blocks } = cutBlocks(source, [task]);
          const block = rewriteTask(blocks[0], 0, { done, text: newText });
          documents.set(date, rest);
          documents.set(target, appendBlocks(documents.get(target), [block]));
        }
        const title = `"${task.title}"`;
        if (target !== date) return `Moved ${title} to ${dayName(target)}`;
        if (text !== undefined && text !== task.text) return `Changed ${title}`;
        return `${done ? "Completed" : "Reopened"} ${title}`;
      });
    },
  },

  delete_task: {
    description: "Delete one task with its subtasks.",
    input: z.strictObject(taskAddress),
    destructive: true,
    async run({ date, ...address }, context) {
      return apply(context, [date], (documents) => {
        const task = findTask(documents.get(date), address);
        documents.set(date, cutBlocks(documents.get(date), [task]).rest);
        return `Deleted "${task.title}"`;
      });
    },
  },

  plan_day: {
    description: `Give a time to every task of the day that has an estimate and no time yet. Important tasks first, then short ones, each into the earliest free gap. A task of ${SPLIT_FROM} minutes or more that fits in no gap is split into parts of at least ${SHORTEST_PART} minutes, written as separate tasks "Title (1/2)", "Title (2/2)". Items that already have a time are not moved. Returns what was placed and what was left out.`,
    input: z.strictObject({
      date: day.optional().describe("Today by default"),
      start: clock.optional().describe("Do not plan earlier than this"),
      end: clock.optional().describe("Do not plan later than this"),
    }),
    async run({ date: requested, start: earliest, end: latest }, context) {
      const { now, dayStart, dayEnd } = context;
      const date = requested ?? now.date;
      if (date < now.date) throw invalid("This day is over.");
      const from = Math.max(toMinutes(earliest ?? dayStart), date === now.date ? now.minutes : 0);
      const to = toMinutes(latest ?? dayEnd);
      let plan;
      const result = await apply(context, [date], (documents) => {
        plan = fillDay(parseDay(documents.get(date)), from, to);
        documents.set(date, writePlan(documents.get(date), plan.placed));
        return `Planned ${count(plan.placed.length, "task")} on ${dayName(date)}`;
      });
      return {
        ...result,
        placed: plan.placed.map(({ item, slots }) => ({
          task: item.title,
          time: slots.map((slot) => formatSlot({ from: slot.start, to: slot.finish })).join(", "),
        })),
        left: plan.left.map(({ item, reason }) => ({ task: item.title, reason })),
      };
    },
  },

  carry_over: {
    description: `Move unfinished tasks from the previous ${CARRY_DAYS} days to a day. Their old times are dropped, estimates are kept. Events stay where they were.`,
    input: z.strictObject({ to: day.optional().describe("Today by default") }),
    async run({ to }, context) {
      const target = to ?? context.now.date;
      const past = datesFrom(shiftDate(target, -CARRY_DAYS), CARRY_DAYS);
      return apply(context, [...past, target], (documents) => {
        const carried = [];
        for (const date of past) {
          const { rest, blocks } = cutBlocks(
            documents.get(date),
            unfinishedTasks(documents.get(date)),
          );
          documents.set(date, rest);
          for (const block of blocks) {
            const [{ text }] = parseDay(block);
            carried.push(rewriteTask(block, 0, { text: withoutSlot(text) }));
          }
        }
        documents.set(target, appendBlocks(documents.get(target), carried));
        return `Carried over ${count(carried.length, "task")} to ${dayName(target)}`;
      });
    },
  },

  repeat_week: {
    description:
      "Copy the events of a week (Monday to Sunday) to the next week, for example a class timetable. Tasks are not copied. Events that are already there are not added twice.",
    input: z.strictObject({
      week: day.optional().describe("Any day of the week to copy; this week by default"),
    }),
    async run({ week }, context) {
      const dates = datesFrom(mondayOf(week ?? context.now.date), 7);
      return apply(context, [...dates, ...dates.map((date) => shiftDate(date, 7))], (documents) => {
        let copied = 0;
        for (const date of dates) {
          const source = documents.get(date);
          const next = shiftDate(date, 7);
          const existing = new Set(eventsOf(documents.get(next)).map((event) => event.text));
          const blocks = eventsOf(source)
            .filter((event) => !existing.has(event.text))
            .map((event) => copyBlock(source, event));
          documents.set(next, appendBlocks(documents.get(next), blocks));
          copied += blocks.length;
        }
        return `Copied ${count(copied, "event")} to the week of ${dayName(shiftDate(dates[0], 7))}`;
      });
    },
  },

  write_day: {
    description:
      "Replace the whole Markdown of a day or the inbox. Fails if it has changed since the given version was read. Prefer the other commands for tasks.",
    input: z.strictObject({
      date: dayOrInbox,
      markdown: z
        .string()
        .max(50_000)
        .transform((text) => text.replace(/\r\n?/g, "\n")),
      version: z.int().describe("Version from get_plan that this text is based on"),
    }),
    destructive: true,
    async run({ date, markdown, version }, context) {
      return apply(context, [date], (documents, stored) => {
        if (stored.get(date).version !== version) {
          throw conflict(
            "This day has changed since you read it. Read it again and redo the edit.",
          );
        }
        documents.set(date, markdown);
        return `Edited ${dayName(date)}`;
      });
    },
  },

  undo: {
    description: "Undo the last change, whoever made it.",
    input: z.strictObject({ change_id: z.int().describe("last_change.id from get_plan") }),
    async run({ change_id: id }, { db }) {
      return { undone: await undo(db, id) };
    },
  },
};

async function apply({ db, actor }, dates, edit) {
  return { change: await change(db, { actor, dates, edit }) };
}

/**
 * Writes the slots into the tasks. A split task keeps its first part, with the subtasks under it;
 * the other parts become tasks of their own right below it.
 */
function writePlan(markdown, placed) {
  const lines = markdown.split("\n");
  for (const { item, slots } of placed.toSorted((a, b) => b.item.line - a.item.line)) {
    const [first, ...others] = slots.map(({ start, finish }, i) => {
      const text = withSlot(item.text, start, finish);
      return slots.length === 1 ? text : withPart(text, i + 1, slots.length);
    });
    lines[item.line] = rewriteTask(lines[item.line], 0, { text: first });
    lines.splice(item.end, 0, ...others.map((text) => `- [ ] ${text}`));
  }
  return lines.join("\n");
}

function unfinishedTasks(markdown) {
  const outermost = [];
  for (const item of parseDay(markdown)) {
    const inside = outermost.length && item.line < outermost.at(-1).end;
    if (item.kind === "task" && !item.done && !inside) outermost.push(item);
  }
  return outermost;
}

function eventsOf(markdown) {
  return parseDay(markdown).filter((item) => item.kind === "event");
}

function dayName(date) {
  return date === INBOX ? "the inbox" : formatDate(date);
}

function count(number, noun) {
  return `${number} ${noun}${number === 1 ? "" : "s"}`;
}

function toMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatSlot({ from, to }) {
  return `${formatMinutes(from)}-${formatMinutes(to)}`;
}
