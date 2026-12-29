import assert from "node:assert/strict";
import { test } from "node:test";
import { shiftDate } from "../public/lib/dates.js";
import { startPlanner } from "./helpers/planner.js";

const planner = await startPlanner();
const { call, post, given, markdown } = planner;

const MON = "2031-03-03";
const TUE = "2031-03-04";
const NEXT_MON = "2031-03-10";

test("get_plan returns days, inbox, free time and overlaps", async () => {
  await given(MON, "- 10:00-12:00 Lecture\n- 11:00-13:00 Dentist");
  await given("inbox", "- [ ] Someday");
  const plan = await call("get_plan", { from: MON, days: 2 });
  assert.deepEqual(
    plan.days.map(({ date, weekday, version }) => [date, weekday, version]),
    [
      [MON, "Monday", 1],
      [TUE, "Tuesday", 0],
    ],
  );
  assert.deepEqual(plan.days[0].free, ["09:00-10:00", "13:00-21:00"]);
  assert.deepEqual(plan.days[0].overlaps, [["10:00-12:00 Lecture", "11:00-13:00 Dentist"]]);
  assert.equal(plan.inbox.markdown, "- [ ] Someday");
  assert.equal(plan.last_change, null);
});

test("new items go below the last item and above closing notes", async () => {
  await given(MON, "# Monday\n- [ ] Trip\n  - [ ] Tickets\n\nSlept badly.");
  await call("add_items", { date: MON, tasks: ["Milk"], events: ["10:00-11:00 Standup"] });
  assert.equal(
    await markdown(MON),
    "# Monday\n- [ ] Trip\n  - [ ] Tickets\n- 10:00-11:00 Standup\n- [ ] Milk\n\nSlept badly.",
  );
});

test("a pasted checkbox is not doubled", async () => {
  await call("add_items", { date: MON, tasks: ["- [ ] Milk", "* Bread"] });
  assert.equal(await markdown(MON), "- [ ] Milk\n- [ ] Bread");
});

test("add_items refuses input that would not become an item", async () => {
  for (const body of [
    { date: MON },
    { date: MON, tasks: ["  "] },
    { date: MON, tasks: ["two\nlines"] },
    { date: MON, events: ["Standup at ten"] },
    { date: "inbox", events: ["10:00 Standup"] },
    { date: "2031-02-30", tasks: ["Milk"] },
    { date: MON, task: ["typo in the field name"] },
  ]) {
    assert.equal((await post("add_items", body)).status, 400, JSON.stringify(body));
  }
  assert.equal(await markdown(MON), undefined);
});

test("a task is found by its text after lines above it changed", async () => {
  await given(MON, "- [ ] New first line\n- [ ] Milk\n- [ ] Bread");
  await call("update_task", { date: MON, task: "Milk", line: 0, done: true });
  assert.equal(await markdown(MON), "- [ ] New first line\n- [x] Milk\n- [ ] Bread");
});

test("identical tasks need a line, and a wrong line changes nothing", async () => {
  await given(MON, "- [ ] Water\n- [ ] Read\n- [ ] Water");
  const water = { date: MON, task: "Water", done: true };
  assert.equal((await post("update_task", water)).status, 409);
  assert.equal((await post("update_task", { ...water, line: 1 })).status, 409);
  await call("update_task", { ...water, line: 2 });
  assert.equal(await markdown(MON), "- [ ] Water\n- [ ] Read\n- [x] Water");
});

test("a task that was reworded by someone else is reported, not guessed", async () => {
  await given(MON, "- [ ] Buy oat milk");
  const { status, body } = await post("update_task", { date: MON, task: "Buy milk", done: true });
  assert.equal(status, 409);
  assert.match(body.error, /no task "Buy milk"/);
});

test("completing a completed task is not a change", async () => {
  await given(MON, "- [x] Milk");
  const { change } = await call("update_task", { date: MON, task: "Milk", done: true });
  assert.equal(change, null);
});

test("moving takes subtasks along and changes both days at once", async () => {
  await given(MON, "- [ ] Trip\n  - [ ] Tickets\n- [ ] Milk");
  await given(TUE, "- [ ] Read");
  const { change } = await call("update_task", { date: MON, task: "Trip", move_to: TUE });
  assert.equal(change.summary, 'Moved "Trip" to Tue 4 Mar');
  assert.equal(await markdown(MON), "- [ ] Milk");
  assert.equal(await markdown(TUE), "- [ ] Read\n- [ ] Trip\n  - [ ] Tickets");
});

test("a subtask moved on its own becomes a normal task", async () => {
  await given(MON, "- [ ] Trip\n  - [ ] Tickets\n    window seat");
  await call("update_task", { date: MON, task: "Tickets", move_to: "inbox" });
  assert.equal(await markdown(MON), "- [ ] Trip");
  assert.equal(await markdown("inbox"), "- [ ] Tickets\n  window seat");
});

test("moving to the inbox turns the slot back into an estimate", async () => {
  await given(MON, "- [ ] ! 14:00-15:30 Essay");
  await call("update_task", { date: MON, task: "! 14:00-15:30 Essay", move_to: "inbox" });
  assert.equal(await markdown("inbox"), "- [ ] ! Essay ~90m");
});

test("text with $ is stored literally", async () => {
  await given(MON, "- [ ] Pay");
  await call("update_task", { date: MON, task: "Pay", text: "Pay $1 and $& more" });
  assert.equal(await markdown(MON), "- [ ] Pay $1 and $& more");
});

test("delete_task removes the task with its details only", async () => {
  await given(MON, "- [ ] Trip\n  - [ ] Tickets\n- [ ] Milk");
  await call("delete_task", { date: MON, task: "Trip" });
  assert.equal(await markdown(MON), "- [ ] Milk");
});

test("plan_day writes times into the day and explains what is left", async () => {
  await given(MON, "- 09:00-12:00 Lecture\n- [ ] Essay ~90m\n- [ ] Someday\nnote");
  const result = await call("plan_day", { date: MON });
  assert.deepEqual(result.placed, [{ task: "Essay", time: "12:00-13:30" }]);
  assert.deepEqual(result.left, [{ task: "Someday", reason: "no estimate" }]);
  assert.equal(
    await markdown(MON),
    "- 09:00-12:00 Lecture\n- [ ] 12:00-13:30 Essay\n- [ ] Someday\nnote",
  );
  assert.equal((await call("plan_day", { date: MON })).change, null);
});

test("plan_day splits a long task into parts, keeping its subtasks with the first", async () => {
  await given(MON, "- 10:00-12:00 Lecture\n- [ ] ! Essay ~2h\n  - [ ] outline\n- [ ] Milk ~10m");
  const result = await call("plan_day", { date: MON, start: "09:00", end: "13:10" });
  assert.deepEqual(result.placed, [
    { task: "Essay", time: "09:00-10:00, 12:00-13:00" },
    { task: "Milk", time: "13:00-13:10" },
  ]);
  assert.equal(
    await markdown(MON),
    [
      "- 10:00-12:00 Lecture",
      "- [ ] ! 09:00-10:00 Essay (1/2)",
      "  - [ ] outline",
      "- [ ] ! 12:00-13:00 Essay (2/2)",
      "- [ ] 13:00-13:10 Milk",
    ].join("\n"),
  );
});

test("plan_day respects the hours it is given and refuses past days", async () => {
  await given(MON, "- [ ] Essay ~90m");
  const { left } = await call("plan_day", { date: MON, start: "18:00", end: "19:00" });
  assert.deepEqual(left, [{ task: "Essay", reason: "does not fit" }]);
  assert.equal((await post("plan_day", { date: "2020-01-01" })).status, 400);
});

test("carry_over moves unfinished tasks without their old times; events stay", async () => {
  const twoWeeksAgo = shiftDate(NEXT_MON, -14);
  await given(shiftDate(NEXT_MON, -15), "- [ ] Too old");
  await given(twoWeeksAgo, "- [ ] Oldest");
  await given(
    TUE,
    `- 10:00-11:00 Lecture
- [ ] 14:00-15:30 Essay
  - [x] outline
  - [ ] draft
- [x] Trip
  - [ ] send photos
- [x] Milk`,
  );
  await given(NEXT_MON, "- [ ] Already here");
  const { change } = await call("carry_over", { to: NEXT_MON });
  assert.equal(change.summary, "Carried over 3 tasks to Mon 10 Mar");
  assert.equal(await markdown(TUE), "- 10:00-11:00 Lecture\n- [x] Trip\n- [x] Milk");
  assert.equal(await markdown(twoWeeksAgo), "");
  assert.equal(
    await markdown(NEXT_MON),
    `- [ ] Already here
- [ ] Oldest
- [ ] Essay ~90m
  - [x] outline
  - [ ] draft
- [ ] send photos`,
  );
});

test("repeat_week copies events once and leaves tasks behind", async () => {
  await given(MON, "- 10:00-11:00 Lecture\n  room 204\n- [ ] Homework");
  await given(NEXT_MON, "- [ ] Prepare");
  await call("repeat_week", { week: "2031-03-09" });
  const expected = "- [ ] Prepare\n- 10:00-11:00 Lecture\n  room 204";
  assert.equal(await markdown(NEXT_MON), expected);
  assert.equal((await call("repeat_week", { week: MON })).change, null);
});

test("write_day accepts only the version it was based on", async () => {
  await given(MON, "old");
  await call("write_day", { date: MON, markdown: "new\r\ntext", version: 1 });
  assert.equal(await markdown(MON), "new\ntext");
  const stale = await post("write_day", { date: MON, markdown: "other", version: 1 });
  assert.equal(stale.status, 409);
  assert.equal(await markdown(MON), "new\ntext");
});
