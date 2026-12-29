import assert from "node:assert/strict";
import { test } from "node:test";
import { ORIGIN, startPlanner, TOKEN } from "./helpers/planner.js";

const { fetch, call, post } = await startPlanner();

const request = (path, { headers, ...init } = {}) =>
  fetch(path, {
    method: "POST",
    body: "{}",
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, ...headers },
  });

test("both doors are closed without the token", async () => {
  for (const path of ["/api/get_plan", "/mcp"]) {
    for (const authorization of ["", "Bearer", "Bearer wrong", TOKEN, `Bearer ${TOKEN}x`]) {
      const response = await request(path, { headers: { authorization } });
      assert.equal(response.status, 401, `${path} ${authorization}`);
    }
  }
});

test("a page on another site cannot use either door", async () => {
  for (const path of ["/api/get_plan", "/mcp"]) {
    const response = await request(path, { headers: { origin: "https://evil.example" } });
    assert.equal(response.status, 403);
  }
  const own = await request("/api/get_plan", { headers: { origin: ORIGIN } });
  assert.equal(own.status, 200);
});

test("bad requests are answered, not crashed on", async () => {
  const cases = [
    ["/api/get_plan", { method: "GET", body: undefined }, 405],
    ["/api/get_plan", { body: "{" }, 400],
    ["/api/get_plan", { body: "null" }, 400],
    ["/api/get_plan", { body: '{"days": 1000}' }, 400],
    ["/api/constructor", {}, 404],
    ["/api/", {}, 404],
    ["/nothing", {}, 404],
    ["/api/write_day", { body: JSON.stringify("x".repeat(300_000)) }, 413],
  ];
  for (const [path, init, status] of cases) {
    const response = await request(path, init);
    assert.equal(response.status, status, `${path} ${init.body?.slice(0, 20)}`);
    assert.ok((await response.json()).error);
  }
});

test("validation errors name the field", async () => {
  const { body } = await post("plan_day", { start: "9am" });
  assert.match(body.error, /HH:MM[\s\S]*start/);
});

test("today comes from TIMEZONE", async () => {
  const { today } = await call("get_plan");
  assert.equal(today, new Date().toISOString().slice(0, 10));
});
