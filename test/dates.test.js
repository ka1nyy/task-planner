import assert from "node:assert/strict";
import { test } from "node:test";
import { datesFrom, isDate, mondayOf, shiftDate, wallClock } from "../public/lib/dates.js";

test("only real calendar dates are accepted", () => {
  assert.equal(isDate("2028-02-29"), true);
  for (const value of ["2027-02-29", "2027-13-01", "2027-1-1", "inbox", ""]) {
    assert.equal(isDate(value), false, value);
  }
});

test("days are counted across month and year ends", () => {
  assert.equal(shiftDate("2027-01-01", -1), "2026-12-31");
  assert.deepEqual(datesFrom("2027-02-27", 3), ["2027-02-27", "2027-02-28", "2027-03-01"]);
});

test("a week starts on Monday, also for a Sunday", () => {
  assert.equal(mondayOf("2027-03-07"), "2027-03-01");
  assert.equal(mondayOf("2027-03-01"), "2027-03-01");
});

test("today and now depend on the time zone, and midnight is 0 minutes", () => {
  const instant = new Date("2027-03-01T19:00:00Z");
  assert.deepEqual(wallClock("Asia/Almaty", instant), { date: "2027-03-02", minutes: 0 });
  assert.deepEqual(wallClock("America/New_York", instant), { date: "2027-03-01", minutes: 840 });
});
