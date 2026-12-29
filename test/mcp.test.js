import assert from "node:assert/strict";
import { test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { ORIGIN, startPlanner, TOKEN } from "./helpers/planner.js";

const { fetch, call, given, markdown } = await startPlanner();

const MON = "2031-03-03";

/** The official MCP client, talking to the Worker instead of the network. */
async function connect(t, options) {
  const client = new Client({ name: "test", version: "1.0.0" }, options);
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", ORIGIN), {
      requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
      fetch: (url, init) => fetch(new URL(url).pathname, init),
    }),
  );
  t.after(() => client.close());
  return client;
}

const useTool = async (client, name, args) => {
  const { content, isError = false } = await client.callTool({ name, arguments: args });
  return { isError, text: content[0].text };
};

test("an MCP client reads the plan, changes it, and the web page can undo it", async (t) => {
  await given(MON, "- 09:00-12:00 Lecture\n- [ ] Essay ~90m");
  const client = await connect(t);
  const plan = JSON.parse((await useTool(client, "get_plan", { from: MON })).text);
  assert.equal(plan.days[0].markdown, "- 09:00-12:00 Lecture\n- [ ] Essay ~90m");

  await useTool(client, "plan_day", { date: MON });
  assert.equal(await markdown(MON), "- 09:00-12:00 Lecture\n- [ ] 12:00-13:30 Essay");

  const { last_change: last } = await call("get_plan");
  assert.equal(last.actor, "mcp");
  await call("undo", { change_id: last.id });
  assert.equal(await markdown(MON), "- 09:00-12:00 Lecture\n- [ ] Essay ~90m");
});

test("tools are listed with schemas, and only get_plan claims to be read-only", async (t) => {
  const { tools } = await (await connect(t)).listTools();
  const readOnly = tools.filter((tool) => tool.annotations.readOnlyHint).map(({ name }) => name);
  assert.deepEqual(readOnly, ["get_plan"]);
  const add = tools.find(({ name }) => name === "add_items");
  assert.deepEqual(add.inputSchema.required, ["date"]);
  assert.equal(add.inputSchema.properties.tasks.items.type, "string");
});

test("a conflict reaches the MCP client as an explanation", async (t) => {
  const client = await connect(t);
  const result = await useTool(client, "update_task", { date: MON, task: "Gone", done: true });
  assert.equal(result.isError, true);
  assert.match(result.text, /read the day again/);
});

test("invalid arguments do not reach the plan", async (t) => {
  const client = await connect(t);
  const result = await useTool(client, "add_items", { date: "tomorrow", tasks: ["Milk"] });
  assert.equal(result.isError, true);
  assert.equal(await markdown("tomorrow"), undefined);
});
