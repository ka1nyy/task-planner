import assert from "node:assert/strict";
import { test } from "node:test";
import { newLines, parseDay, parseText, withoutSlot, withSlot } from "../public/lib/markdown.js";

const brief = (markdown) => parseDay(markdown).map(({ kind, title }) => `${kind}: ${title}`);

test("a task text is split into priority, time, estimate and title", () => {
  assert.deepEqual(parseText("!! 9:05-10:30 Essay #uni ~90m"), {
    priority: 2,
    start: 545,
    finish: 630,
    estimate: 90,
    title: "Essay #uni",
  });
});

test("Cyrillic ~25м and Obsidian-style spaced times are understood", () => {
  assert.equal(parseText("Почта ~25м").estimate, 25);
  assert.equal(parseText("Essay ~3h").estimate, 180);
  assert.equal(parseText("Thesis ~10h").estimate, 600);
  assert.equal(parseText("Essay ~1h30m").estimate, 90);
  assert.equal(parseText("Курсовая ~2ч").title, "Курсовая");
  assert.equal(parseText("Курсовая ~2ч").estimate, 120);
  const { start, finish, title } = parseText("10:00 – 10:30 Wake up");
  assert.deepEqual([start, finish, title], [600, 630, "Wake up"]);
});

test("text that only looks like markup stays in the title", () => {
  for (const text of ["25:00 Impossible", "10:00-10:75 Typo", "10:00", "~15m", "!important"]) {
    const { title, start, estimate } = parseText(text);
    assert.deepEqual([title, start, estimate], [text, null, null], text);
  }
});

test("a checkbox is a task, a line starting with a time is an event, the rest is notes", () => {
  const markdown = `# Friday
- 10:00-11:30 Algorithms
14:00 Dentist
- [ ] Buy milk
- [x] Call home
* [X] Also done
- plain bullet
10:00 
Meet at 10:00`;
  assert.deepEqual(brief(markdown), [
    "event: Algorithms",
    "event: Dentist",
    "task: Buy milk",
    "task: Call home",
    "task: Also done",
  ]);
  assert.deepEqual(
    parseDay(markdown).map((item) => item.done),
    [false, false, false, true, true],
  );
});

test("an item owns the deeper lines below it, up to a blank line or the next item", () => {
  const items = parseDay(`- [ ] Trip
  - [ ] Tickets
    window seat
  packing list
- [ ] Other

  loose text`);
  assert.deepEqual(
    items.map(({ title, line, end }) => [title, line, end]),
    [
      ["Trip", 0, 4],
      ["Tickets", 1, 3],
      ["Other", 4, 5],
    ],
  );
});

test("an indented time under a task is a detail, not an event", () => {
  assert.deepEqual(brief("- [ ] Call Dana\n  10:00 no answer"), ["task: Call Dana"]);
});

test("checkboxes in code blocks are ignored, but an unclosed fence hides nothing", () => {
  assert.deepEqual(brief("```\n- [ ] example\n```\n- [ ] real"), ["task: real"]);
  assert.deepEqual(brief("```\n- [ ] real"), ["task: real"]);
});

test("planning a task and taking the time back gives the original text", () => {
  const planned = withSlot("!! Essay #uni ~90m", 14 * 60, 15 * 60 + 30);
  assert.equal(planned, "!! 14:00-15:30 Essay #uni");
  assert.equal(withoutSlot(planned), "!! Essay #uni ~90m");
});

test("dropping a time without a known length does not invent an estimate", () => {
  assert.equal(withoutSlot("18:00 Gym"), "Gym");
  assert.equal(withoutSlot("23:00-01:00 Night train"), "Night train");
  assert.equal(withoutSlot("No   time here"), "No   time here");
});

test("new lines are found by content, so lines that only moved are not new", () => {
  const before = "- [ ] A\n- [ ] B\n- [ ] B";
  assert.deepEqual([...newLines(before, "- [ ] B\n- [x] A\n- [ ] B\n- [ ] B")], [1, 3]);
  assert.deepEqual([...newLines(before, before)], []);
});
