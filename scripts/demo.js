/** Starts the planner locally with a made-up week. The data is created anew on every start. */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { demoWeek } from "../demo/week.js";
import { wallClock } from "../public/lib/dates.js";

const TOKEN = "demo";
const PORT = Number(process.env.PORT ?? 8787);
const STATE = ".wrangler/demo";

const root = fileURLToPath(new URL("..", import.meta.url));
const wrangler = join(root, "node_modules/wrangler/bin/wrangler.js");
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const documents = demoWeek(wallClock(timeZone).date);

// A demo that is still running would lose its database below, so check before deleting anything.
const probe = createServer().listen(PORT, "localhost");
await once(probe, "listening").catch(() => {
  console.error(`Port ${PORT} is in use. Is the demo already running?`);
  process.exit(1);
});
probe.close();

rmSync(join(root, STATE), { recursive: true, force: true });
mkdirSync(join(root, STATE), { recursive: true });
const seed = join(root, STATE, "seed.sql");
const quote = (text) => `'${text.replaceAll("'", "''")}'`;
writeFileSync(
  seed,
  Object.entries(documents)
    .map(
      ([date, markdown]) => `INSERT INTO documents VALUES (${quote(date)}, ${quote(markdown)}, 1);`,
    )
    .join("\n"),
);

const database = ["task-planner", "--local", "--persist-to", STATE];
run("d1", "migrations", "apply", ...database);
run("d1", "execute", ...database, "--file", seed);

console.log(`\n  Open http://localhost:${PORT}/#token=${TOKEN}\n  Stop with Ctrl+C\n`);
const variables = [`API_TOKEN:${TOKEN}`, `TIMEZONE:${timeZone}`].flatMap((v) => ["--var", v]);
spawn(
  process.execPath,
  [wrangler, "dev", "--port", PORT, "--persist-to", STATE, "--log-level", "warn", ...variables],
  { cwd: root, stdio: "inherit", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } },
).on("exit", (code) => process.exit(code ?? 0));

function run(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [wrangler, ...args], {
    cwd: root,
    env: { ...process.env, CI: "1" }, // answers the "apply migrations?" question
    encoding: "utf8",
  });
  if (status === 0) return;
  console.error(stdout + stderr);
  process.exit(1);
}
