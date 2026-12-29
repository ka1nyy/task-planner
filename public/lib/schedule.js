const MIDNIGHT = 24 * 60;
const DEFAULT_LENGTH = 30; // for "18:00 Gym", where nobody said how long it takes
const ROUND_TO = 5;
// A task this long may be done in several sittings; shorter ones are planned whole or not at all.
export const SPLIT_FROM = 90;
export const SHORTEST_PART = 30;

function slotOf(item) {
  let to = item.finish ?? item.start + (item.estimate ?? DEFAULT_LENGTH);
  if (to < item.start) to = MIDNIGHT; // 23:00-01:00 runs past midnight
  return { from: item.start, to: Math.min(to, MIDNIGHT) };
}

function timedSlots(items) {
  return items
    .filter((item) => item.start !== null)
    .map((item) => ({ item, ...slotOf(item) }))
    .sort((a, b) => a.from - b.from);
}

/** Completed tasks give their time back. */
function occupying(items) {
  return timedSlots(items.filter((item) => !item.done));
}

/** Pairs of items that need the same minute. */
export function findOverlaps(items) {
  const slots = occupying(items);
  return slots.flatMap((a, i) =>
    slots
      .slice(i + 1)
      .filter((b) => b.from < a.to)
      .map((b) => [a.item, b.item]),
  );
}

export function freeGaps(items, from, to) {
  const gaps = [];
  let cursor = from;
  for (const slot of occupying(items)) {
    if (slot.from > cursor) gaps.push({ from: cursor, to: Math.min(slot.from, to) });
    cursor = Math.max(cursor, slot.to);
    if (cursor >= to) break;
  }
  if (cursor < to) gaps.push({ from: cursor, to });
  return gaps.filter((gap) => gap.to > gap.from);
}

/** Minutes the day asks for: occupied time, counting overlaps once, plus unplanned estimates. */
export function plannedMinutes(items) {
  let total = 0;
  let cursor = 0;
  for (const { from, to } of occupying(items)) {
    total += Math.max(0, to - Math.max(from, cursor));
    cursor = Math.max(cursor, to);
  }
  for (const item of waiting(items)) total += item.estimate ?? 0;
  return total;
}

/** Open tasks without a time. Subtasks are part of their parent, so they are not planned alone. */
function waiting(items) {
  return items.filter(
    (item) => item.kind === "task" && !item.done && item.start === null && item.indent === 0,
  );
}

/**
 * Puts waiting tasks into free time: important first, then short ones, each into the earliest gap
 * that fits. A task of SPLIT_FROM minutes or more that fits in no gap is split over the earliest
 * gaps, in parts of at least SHORTEST_PART minutes. Nothing that already has a time is moved.
 *
 * Every placed task gets one slot, or several if it was split. `splitFrom: Infinity` turns
 * splitting off.
 */
export function fillDay(items, from, to, { splitFrom = SPLIT_FROM } = {}) {
  const gaps = freeGaps(items, from, to);
  const queue = waiting(items).sort(
    (a, b) => b.priority - a.priority || a.estimate - b.estimate || a.line - b.line,
  );
  const placed = [];
  const left = [];
  for (const item of queue) {
    if (item.estimate === null) {
      left.push({ item, reason: "no estimate" });
      continue;
    }
    const slots =
      fitWhole(gaps, item.estimate) ??
      (item.estimate >= splitFrom ? fitInParts(gaps, item.estimate) : null);
    if (slots) placed.push({ item, slots });
    else left.push({ item, reason: "does not fit" });
  }
  return { placed, left };
}

function fitWhole(gaps, length) {
  const gap = gaps.find((g) => roundUp(g.from) + length <= g.to);
  return gap ? [take(gap, length)] : null;
}

/** Fills gaps from the earliest on, never leaving a remainder shorter than SHORTEST_PART. */
function fitInParts(gaps, length) {
  const parts = [];
  let rest = length;
  for (const gap of gaps) {
    const room = gap.to - roundUp(gap.from);
    let part = Math.min(room, rest);
    if (rest - part > 0 && rest - part < SHORTEST_PART) part = rest - SHORTEST_PART;
    if (part < SHORTEST_PART) continue;
    parts.push({ gap, part });
    rest -= part;
    if (rest === 0) return parts.map(({ gap, part }) => take(gap, part));
  }
  return null;
}

function take(gap, length) {
  const start = roundUp(gap.from);
  gap.from = start + length;
  return { start, finish: gap.from };
}

function roundUp(minutes) {
  return Math.ceil(minutes / ROUND_TO) * ROUND_TO;
}

/**
 * Places timed items side by side for drawing. Every group of overlapping slots is split into as
 * many lanes as it needs.
 */
export function layOut(items) {
  const placed = [];
  let group = [];
  let laneEnds = [];
  const closeGroup = () => {
    placed.push(...group.map((slot) => ({ ...slot, lanes: laneEnds.length })));
    group = [];
    laneEnds = [];
  };
  for (const slot of timedSlots(items)) {
    if (laneEnds.every((end) => end <= slot.from)) closeGroup();
    const free = laneEnds.findIndex((end) => end <= slot.from);
    const lane = free === -1 ? laneEnds.length : free;
    laneEnds[lane] = slot.to;
    group.push({ ...slot, lane });
  }
  closeGroup();
  return placed;
}
