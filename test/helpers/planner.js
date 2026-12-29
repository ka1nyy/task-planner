import { after, beforeEach } from "node:test";
import { createTestHarness } from "wrangler";

export const ORIGIN = "http://planner.test";
export const TOKEN = "test-token";

const root = new URL("../../", import.meta.url);

/**
 * Runs the bundle that `wrangler deploy` would upload in workerd, the Workers runtime, with the
 * settings from wrangler.toml and an empty local D1. Tables are emptied before every test.
 */
export async function startPlanner(secrets = { API_TOKEN: TOKEN }) {
  const server = createTestHarness({
    workers: [
      {
        configPath: new URL("wrangler.toml", root),
        prebuiltWorkerDir: new URL("dist", root),
        vars: { TIMEZONE: "UTC" },
        secrets,
      },
    ],
  });
  after(() => server.close());
  await server.listen();
  const worker = server.getWorker();
  await worker.applyD1Migrations("DB");
  const { DB: db } = await worker.getEnv();
  beforeEach(() => db.batch(["documents", "changes"].map((t) => db.prepare(`DELETE FROM ${t}`))));

  const fetch = (path, init) => server.fetch(ORIGIN + path, init);

  async function post(command, body = {}) {
    const response = await fetch(`/api/${command}`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  /** Calls a command that is expected to succeed. */
  async function call(command, body) {
    const response = await post(command, body);
    if (response.status !== 200) throw new Error(`${command}: ${JSON.stringify(response)}`);
    return response.body;
  }

  return {
    db,
    fetch,
    post,
    call,
    /** Puts a document in place without going through the planner. */
    async given(date, markdown) {
      await db
        .prepare("INSERT INTO documents (date, markdown, version) VALUES (?, ?, 1)")
        .bind(date, markdown)
        .run();
    },
    async markdown(date) {
      const row = await db
        .prepare("SELECT markdown FROM documents WHERE date = ?")
        .bind(date)
        .first();
      return row?.markdown;
    },
  };
}
