import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import initSqlJs from "sql.js";
import { createMcpClient, parseMessage, scenarios } from "../demo/console.js";
import { d1Database } from "../demo/d1.js";
import { DEMO_TOKEN, lateMorningZone, startDemo } from "../demo/engine.js";
import { wallClock } from "../public/lib/dates.js";

const SQL = await initSqlJs();
const schema = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
const DAY = 86_400_000;

// The Worker reads the real clock, so the demo is seeded for now, as in the browser.
function startedDemo({ instant = new Date(), saved = null } = {}) {
  const store = { saved };
  const send = startDemo({ SQL, schema, saved, save: (state) => (store.saved = state), instant });
  const entries = [];
  const mcp = createMcpClient({ send, token: DEMO_TOKEN });
  const client = scenarios(mcp.callTool, (...entry) => entries.push(entry));
  const page = async (command, body = {}) => {
    const response = await send(`/api/${command}`, {
      method: "POST",
      headers: { authorization: `Bearer ${DEMO_TOKEN}` },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const today = async () => (await page("get_plan")).body.days[0];
  return { store, mcp, client, entries, page, today };
}

test("a change sent over MCP is what the page reads next, and the page can undo it", async () => {
  const { client, entries, page, today } = startedDemo();
  await client.plan();
  const [tool, outcome, says] = entries.at(-1);
  assert.equal(tool, "plan_day");
  assert.equal(outcome.isError, false);
  assert.match(says, /Left out: Call grandma \(no estimate\)/);
  assert.match((await today()).markdown, /- \[ \] !! \d\d:\d\d-\d\d:\d\d Essay on indexes/);

  const { body: plan } = await page("get_plan");
  assert.equal(plan.last_change.actor, "mcp");
  await page("undo", { change_id: plan.last_change.id });
  assert.match((await today()).markdown, /- \[ \] !! Essay on indexes ~90m/);
});

test("a write based on an old version is refused over MCP and changes nothing", async () => {
  const { client, entries, page, today } = startedDemo();
  await page("add_items", { date: (await today()).date, tasks: ["Water the plants ~10m"] });
  const before = await today();
  await client.staleWrite();
  const [tool, outcome, says] = entries.at(-1);
  assert.equal(tool, "write_day");
  assert.equal(outcome.isError, true);
  assert.match(outcome.value, /changed since you read it/);
  assert.match(says, /409/);
  assert.deepEqual(await today(), before);
});

test("completing a task finds it by its text even after lines were added above it", async () => {
  const { client, entries, page, today } = startedDemo();
  const { date, markdown } = await today();
  await page("write_day", { date, markdown: `# Wednesday\n\n${markdown}`, version: 1 });
  await client.complete();
  assert.equal(entries.at(-1)[1].isError, false);
  assert.match((await today()).markdown, /- \[x\] !! Essay on indexes ~90m/);
});

test("carry over brings yesterday's open task with its time turned back into an estimate", async () => {
  const { client, today } = startedDemo();
  await client.carryOver();
  assert.match((await today()).markdown, /- \[ \] Review the pull request ~45m$/m);
});

test("the demo continues from the saved state, but starts a fresh week when the week is over", async () => {
  const first = startedDemo();
  await first.client.add();
  const resumed = startedDemo({ saved: first.store.saved });
  assert.match((await resumed.today()).markdown, /Water the plants ~10m/);

  const lastWeek = startedDemo({ instant: new Date(Date.now() - 7 * DAY) });
  await lastWeek.client.add();
  const fresh = startedDemo({ saved: lastWeek.store.saved });
  assert.notEqual(fresh.store.saved.week, lastWeek.store.saved.week);
  assert.doesNotMatch((await fresh.today()).markdown, /Water the plants/);
});

test("a demo opened again later in the week keeps its changes and is late in the morning again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2031, 2, 4, 9, 30) });
  const first = startedDemo();
  await first.client.add();
  t.mock.timers.setTime(Date.UTC(2031, 2, 5, 19, 30));
  const later = startedDemo({ saved: first.store.saved });
  const { body: plan } = await later.page("get_plan", { from: "2031-03-04" });
  assert.equal(plan.today, "2031-03-05");
  assert.equal(plan.now, "11:30");
  assert.match(plan.days[0].markdown, /Water the plants ~10m/);
});

test("a saved database that cannot be read is replaced by a fresh week", async () => {
  const first = startedDemo();
  const damaged = { ...first.store.saved, database: new TextEncoder().encode("not a database") };
  const demo = startedDemo({ saved: damaged });
  assert.match((await demo.today()).markdown, /Essay on indexes ~90m/);
  assert.notEqual(demo.store.saved, damaged);
});

test("the demo clock is late in the morning whenever the page is opened", () => {
  for (let hour = 0; hour < 24; hour++) {
    const instant = new Date(Date.UTC(2031, 2, 5, hour, 30));
    const { minutes } = wallClock(lateMorningZone(instant), instant);
    assert.equal(minutes, 11 * 60 + 30, `at ${hour}:30 UTC`);
  }
});

test("a batch is one transaction: a stale write undoes the statements before it", async () => {
  const sqlite = new SQL.Database();
  sqlite.exec(schema);
  sqlite.exec("INSERT INTO documents VALUES ('2031-03-03', 'kept', 1)");
  const db = d1Database(sqlite);
  const upsert = (date, version) =>
    db
      .prepare(
        `INSERT INTO documents VALUES (?, 'new', ?)
         ON CONFLICT (date) DO UPDATE SET markdown = excluded.markdown, version = excluded.version`,
      )
      .bind(date, version);
  await assert.rejects(db.batch([upsert("2031-03-04", 1), upsert("2031-03-03", 1)]), /stale/);
  const { results } = await db.prepare("SELECT date, markdown FROM documents").all();
  assert.deepEqual(results, [{ date: "2031-03-03", markdown: "kept" }]);
});

test("the console lists every command as a tool, and bad arguments come back as an error", async () => {
  const { mcp, today } = startedDemo();
  const tools = await mcp.listTools();
  assert.equal(tools.length, 9);
  assert.ok(tools.every(({ description, inputSchema }) => description && inputSchema));
  const before = await today();
  const outcome = await mcp.callTool("add_items", { date: "tomorrow", tasks: ["Milk"] });
  assert.equal(outcome.isError, true);
  assert.match(outcome.value, /date/);
  assert.deepEqual(await today(), before);
});

test("an MCP answer is read from JSON or from a server-sent event", () => {
  const message = { jsonrpc: "2.0", id: 1, result: {} };
  assert.deepEqual(parseMessage(JSON.stringify(message), "application/json"), message);
  const event = `event: message\ndata: ${JSON.stringify(message)}\n\n`;
  assert.deepEqual(parseMessage(event, "text/event-stream"), message);
});
