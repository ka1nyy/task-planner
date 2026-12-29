import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMinutes, parseDay } from "../public/lib/markdown.js";
import { fillDay, findOverlaps, freeGaps, layOut, plannedMinutes } from "../public/lib/schedule.js";

const at = (hours, minutes = 0) => hours * 60 + minutes;
const slots = (gaps) => gaps.map(({ from, to }) => `${formatMinutes(from)}-${formatMinutes(to)}`);
/** "09:00" for a task in one piece, "09:00-10:00, 20:00-20:30" for a split one. */
const slotsText = (parts) =>
  parts.length === 1
    ? formatMinutes(parts[0].start)
    : parts
        .map(({ start, finish }) => `${formatMinutes(start)}-${formatMinutes(finish)}`)
        .join(", ");

function plan(markdown, from = at(9), to = at(21)) {
  const { placed, left } = fillDay(parseDay(markdown), from, to);
  return {
    placed: placed.map(({ item, slots }) => `${slotsText(slots)} ${item.title}`),
    left: left.map(({ item, reason }) => `${item.title}: ${reason}`),
  };
}

test("free time is what events and open tasks leave", () => {
  const items = parseDay(`- 10:00-11:30 Lecture
- [ ] 11:00-12:00 Overlapping task
- [x] 13:00-14:00 Finished early
- 20:30-22:00 Film`);
  assert.deepEqual(slots(freeGaps(items, at(9), at(21))), ["09:00-10:00", "12:00-20:30"]);
});

test("an item without an end blocks its estimate, or half an hour", () => {
  const items = parseDay("- 10:00 Standup\n- [ ] 12:00 Report ~90m");
  assert.deepEqual(slots(freeGaps(items, at(10), at(14))), ["10:30-12:00", "13:30-14:00"]);
});

test("an event past midnight blocks the rest of the day", () => {
  assert.deepEqual(slots(freeGaps(parseDay("- 23:00-01:00 Train"), at(22), at(24))), [
    "22:00-23:00",
  ]);
});

test("overlaps are reported in pairs; touching items do not overlap", () => {
  const items = parseDay(`- 10:00-12:00 A
- 11:00-11:30 B
- [ ] 11:15-13:00 C
- 13:00-14:00 D
- [x] 10:00-14:00 Done`);
  assert.deepEqual(
    findOverlaps(items).map(([a, b]) => a.title + b.title),
    ["AB", "AC", "BC"],
  );
});

test("planned time counts overlaps once and adds unplanned estimates", () => {
  const items = parseDay(`- 10:00-12:00 A
- 11:00-13:00 B
- [ ] Essay ~45m
  - [ ] outline ~20m
- [x] Done ~60m
- [ ] No estimate`);
  assert.equal(plannedMinutes(items), 180 + 45);
});

test("important tasks are placed first, then short ones, around what is fixed", () => {
  const { placed, left } = plan(
    `- 10:00-12:00 Lecture
- [ ] Long read ~120m
- [ ] Email ~15m
- [ ] !! Essay ~90m
- [ ] ! Call ~30m`,
  );
  assert.deepEqual(placed, ["12:00 Essay", "09:00 Call", "09:30 Email", "13:30 Long read"]);
  assert.deepEqual(left, []);
});

test("the plan says why something was left out", () => {
  assert.deepEqual(plan("- 10:00-20:00 Shift\n- [ ] Call ~75m\n- [ ] Someday"), {
    placed: [],
    left: ["Someday: no estimate", "Call: does not fit"],
  });
});

test("a long task that fits in no gap is split over the earliest gaps", () => {
  assert.deepEqual(plan("- 10:00-20:00 Shift\n- [ ] Essay ~90m").placed, [
    "09:00-10:00, 20:00-20:30 Essay",
  ]);
});

test("splitting can be turned off", () => {
  const items = parseDay("- 10:00-20:00 Shift\n- [ ] Essay ~90m");
  const { left } = fillDay(items, at(9), at(21), { splitFrom: Infinity });
  assert.deepEqual(
    left.map(({ reason }) => reason),
    ["does not fit"],
  );
});

test("a long task that fits somewhere whole is not split", () => {
  assert.deepEqual(plan("- 10:00-11:00 Lecture\n- [ ] Essay ~90m").placed, ["11:00 Essay"]);
});

test("no part of a split task is shorter than half an hour", () => {
  assert.deepEqual(plan("- 10:30-20:00 Shift\n- [ ] Essay ~110m").placed, [
    "09:00-10:20, 20:00-20:30 Essay",
  ]);
  assert.deepEqual(plan("- 10:00-20:40 Shift\n- [ ] Essay ~90m").left, ["Essay: does not fit"]);
  assert.deepEqual(plan("- 09:20-10:00 Gym\n- 11:00-20:00 Shift\n- [ ] Essay ~120m").placed, [
    "10:00-11:00, 20:00-21:00 Essay",
  ]);
});

test("a split takes only the time that shorter tasks of the same priority leave", () => {
  assert.deepEqual(plan("- 10:00-20:00 Shift\n- [ ] Essay ~90m\n- [ ] Email ~45m"), {
    placed: ["09:00 Email"],
    left: ["Essay: does not fit"],
  });
});

test("a task may end exactly when the gap ends", () => {
  assert.deepEqual(plan("- 10:00-21:00 Shift\n- [ ] Essay ~60m").placed, ["09:00 Essay"]);
});

test("planning in the middle of the day starts at the next five minutes", () => {
  assert.deepEqual(plan("- [ ] A ~10m\n- [ ] B ~10m", at(13, 2)).placed, ["13:05 A", "13:15 B"]);
});

test("subtasks are not planned separately from their parent", () => {
  assert.deepEqual(plan("- [ ] Essay ~60m\n  - [ ] outline ~20m").placed, ["09:00 Essay"]);
});

test("overlapping items get lanes, and a freed lane is used again", () => {
  const items = parseDay(`- 09:00-12:00 A
- 09:30-10:00 B
- 10:00-11:00 C
- 12:00-13:00 D`);
  assert.deepEqual(
    layOut(items).map(({ item, lane, lanes }) => `${item.title}${lane + 1}/${lanes}`),
    ["A1/2", "B2/2", "C2/2", "D1/1"],
  );
});
