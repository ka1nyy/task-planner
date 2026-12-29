import assert from "node:assert/strict";
import { test } from "node:test";
import { startPlanner, TOKEN } from "./helpers/planner.js";

test("without API_TOKEN nobody gets in, not even with an empty token", async () => {
  const { fetch } = await startPlanner({ API_TOKEN: "" });
  for (const authorization of ["", "Bearer ", `Bearer ${TOKEN}`]) {
    const response = await fetch("/api/get_plan", {
      method: "POST",
      headers: { authorization },
      body: "{}",
    });
    assert.equal(response.status, 500);
  }
});
