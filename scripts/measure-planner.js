/**
 * Measures how much of the free time "Plan my day" fills, with and without splitting long tasks.
 *
 * Makes up days with random events and tasks (fixed seed, so every run prints the same numbers)
 * and plans each one twice: with tasks kept whole, and with the current rule that splits tasks of
 * SPLIT_FROM minutes or more when they fit in no gap. Both are compared with an exhaustive search
 * over every way to put the same tasks, whole, into the same gaps. That search ignores priority,
 * so it is an upper bound for whole tasks, not a plan anyone would want.
 *
 *   node scripts/measure-planner.js [days]
 */
import { formatMinutes, parseDay } from "../public/lib/markdown.js";
import { fillDay, freeGaps, SPLIT_FROM } from "../public/lib/schedule.js";

const DAYS = Number(process.argv[2] ?? 2000);
const SEED = 20261230;
const DAY_END = 21 * 60;
const ESTIMATES = [10, 15, 20, 30, 45, 60, 90, 120, 180];
const EVENT_LENGTHS = [30, 45, 60, 90, 120];

const random = mulberry32(SEED);
const pick = (list) => list[Math.floor(random() * list.length)];
const between = (low, high) => low + Math.floor(random() * (high - low + 1));

const rows = {
  whole: { tasks: 0, minutes: 0 },
  split: { tasks: 0, minutes: 0, splitTasks: 0, parts: 0 },
  best: { tasks: 0, minutes: 0 },
};
for (let day = 0; day < DAYS; day++) {
  const { markdown, from } = randomDay();
  const items = parseDay(markdown);
  add(rows.whole, fillDay(items, from, DAY_END, { splitFrom: Infinity }).placed);
  const { placed } = fillDay(items, from, DAY_END);
  add(rows.split, placed);
  for (const { slots } of placed) {
    if (slots.length > 1) {
      rows.split.splitTasks++;
      rows.split.parts += slots.length;
    }
  }
  const capacities = freeGaps(items, from, DAY_END).map((gap) => gap.to - roundUp(gap.from));
  const best = bestPacking(
    items.filter((item) => item.kind === "task").map((item) => item.estimate),
    capacities,
  );
  rows.best.tasks += best.tasks;
  rows.best.minutes += best.minutes;
}

const cell = (value, whole) => `${value} (${((100 * value) / whole).toFixed(1)}%)`.padEnd(18);
console.log(`${DAYS} random days, seed ${SEED}. Percentages are of the best whole-task packing.\n`);
console.log(`${"".padEnd(30)}${"tasks placed".padEnd(18)}minutes placed`);
for (const [label, row] of [
  ["whole tasks only", rows.whole],
  [`split from ${SPLIT_FROM} min (current)`, rows.split],
]) {
  console.log(
    `${label.padEnd(30)}${cell(row.tasks, rows.best.tasks)}${cell(row.minutes, rows.best.minutes)}`.trimEnd(),
  );
}
console.log(
  `${"best whole-task packing".padEnd(30)}${String(rows.best.tasks).padEnd(18)}${rows.best.minutes}`,
);
console.log(
  `\n${rows.split.splitTasks} tasks were split, into ${(rows.split.parts / rows.split.splitTasks).toFixed(1)} parts on average.`,
);

function add(row, placed) {
  row.tasks += placed.length;
  row.minutes += placed.reduce((sum, { item }) => sum + item.estimate, 0);
}

/** A day from 09:00 to 21:00, planned from a random moment between 09:00 and 15:00. */
function randomDay() {
  const lines = [];
  for (let i = between(1, 5); i > 0; i--) {
    const start = between(18, 40) * 30;
    lines.push(`- ${formatMinutes(start)}-${formatMinutes(start + pick(EVENT_LENGTHS))} Event`);
  }
  for (let i = between(3, 8); i > 0; i--) {
    const priority = pick(["", "", "", "! ", "! ", "!! "]);
    lines.push(`- [ ] ${priority}Task ${i} ~${pick(ESTIMATES)}m`);
  }
  return { markdown: lines.join("\n"), from: between(9 * 60, 15 * 60) };
}

/** The most tasks, and separately the most minutes, that fit whole: every assignment is tried. */
function bestPacking(tasks, capacities) {
  const free = [...capacities];
  const best = { tasks: 0, minutes: 0 };
  (function place(index, count, minutes) {
    if (index === tasks.length) {
      best.tasks = Math.max(best.tasks, count);
      best.minutes = Math.max(best.minutes, minutes);
      return;
    }
    place(index + 1, count, minutes);
    const tried = new Set();
    for (let gap = 0; gap < free.length; gap++) {
      // Gaps with the same room left are interchangeable; trying one of them is enough.
      if (free[gap] < tasks[index] || tried.has(free[gap])) continue;
      tried.add(free[gap]);
      free[gap] -= tasks[index];
      place(index + 1, count + 1, minutes + tasks[index]);
      free[gap] += tasks[index];
    }
  })(0, 0, 0);
  return best;
}

function roundUp(minutes) {
  return Math.ceil(minutes / 5) * 5;
}

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
