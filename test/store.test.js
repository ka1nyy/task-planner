import assert from "node:assert/strict";
import { test } from "node:test";
import { startPlanner } from "./helpers/planner.js";

const { db, call, post, given, markdown } = await startPlanner();

const MON = "2031-03-03";
const TUE = "2031-03-04";

const undoLast = async () => {
  const { last_change: last } = await call("get_plan");
  return call("undo", { change_id: last.id });
};

test("simultaneous edits of one day all survive", async () => {
  const names = ["A", "B", "C", "D", "E"];
  await Promise.all(names.map((name) => call("add_items", { date: MON, tasks: [name] })));
  const lines = (await markdown(MON)).split("\n").toSorted();
  assert.deepEqual(
    lines,
    names.map((name) => `- [ ] ${name}`),
  );
});

test("the same task moved twice at once ends up in one place", async () => {
  await given(MON, "- [ ] Essay");
  const move = (to) => post("update_task", { date: MON, task: "Essay", move_to: to });
  const statuses = (await Promise.all([move(TUE), move("inbox")])).map(({ status }) => status);
  assert.deepEqual(statuses.toSorted(), [200, 409]);
  const copies = [await markdown(TUE), await markdown("inbox")].filter(Boolean);
  assert.deepEqual(copies, ["- [ ] Essay"]);
});

test("the database refuses a stale write and rolls back the whole batch", async () => {
  await given(MON, "- [ ] Essay");
  const write = (date, version) =>
    db
      .prepare(
        `INSERT INTO documents VALUES (?, 'overwritten', ?)
         ON CONFLICT (date) DO UPDATE SET markdown = excluded.markdown, version = excluded.version`,
      )
      .bind(date, version);
  await assert.rejects(db.batch([write(TUE, 1), write(MON, 1)]), /stale document/);
  assert.equal(await markdown(MON), "- [ ] Essay");
  assert.equal(await markdown(TUE), undefined);
});

test("undo restores every document of a change, newest first", async () => {
  await given(MON, "- [ ] Essay");
  await call("update_task", { date: MON, task: "Essay", move_to: TUE });
  await call("update_task", { date: TUE, task: "Essay", done: true });
  assert.deepEqual(await undoLast(), { undone: 'Completed "Essay"' });
  assert.deepEqual(await undoLast(), { undone: 'Moved "Essay" to Tue 4 Mar' });
  assert.equal(await markdown(MON), "- [ ] Essay");
  assert.equal(await markdown(TUE), "");
  assert.equal((await call("get_plan")).last_change, null);
});

test("undo of anything but the newest change is refused", async () => {
  const first = await call("add_items", { date: MON, tasks: ["A"] });
  await call("add_items", { date: TUE, tasks: ["B"] });
  assert.equal((await post("undo", { change_id: first.change.id })).status, 409);
  assert.equal(await markdown(MON), "- [ ] A");
});

test("a late second undo cannot hit a newer change that reused the id", async () => {
  const first = await call("add_items", { date: MON, tasks: ["A"] });
  await call("undo", { change_id: first.change.id });
  await call("add_items", { date: MON, tasks: ["B"] });
  assert.equal((await post("undo", { change_id: first.change.id })).status, 409);
  assert.equal(await markdown(MON), "- [ ] B");
});

test("text written before an undo cannot be saved over it", async () => {
  await given(MON, "one");
  await call("write_day", { date: MON, markdown: "two", version: 1 });
  await undoLast();
  assert.equal((await post("write_day", { date: MON, markdown: "three", version: 1 })).status, 409);
});

test("only the last hundred changes are kept", async () => {
  await db
    .prepare(
      `INSERT INTO changes (actor, summary, before, created_at)
       SELECT 'web', 'old', '{}', '' FROM json_each(?)`,
    )
    .bind(JSON.stringify(Array(150).fill(0)))
    .run();
  await call("add_items", { date: MON, tasks: ["A"] });
  const { total } = await db.prepare("SELECT COUNT(*) AS total FROM changes").first();
  assert.equal(total, 100);
});
