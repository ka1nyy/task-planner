import { mondayOf, wallClock } from "../public/lib/dates.js";
import worker from "../src/worker.js";
import { d1Database } from "./d1.js";
import { demoWeek } from "./week.js";

export const DEMO_TOKEN = "demo";

// Requests never leave the tab; the Worker only needs a URL to route on.
const ORIGIN = "https://planner.invalid";

// crypto.subtle.timingSafeEqual is a Workers addition to Web Crypto. The Worker compares two
// SHA-256 digests with it, so a loop over every byte keeps the same property.
crypto.subtle.timingSafeEqual ??= (a, b) => {
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = left.length ^ right.length;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i % right.length];
  return difference === 0;
};

/**
 * Runs the planner's Worker in this page: the same routing, commands, MCP server and SQL, with
 * SQLite compiled to WebAssembly in place of D1.
 *
 * Returns a `fetch` for the Worker. `saved` is the last state given to `save`, or null. A saved
 * state from an earlier week, or one that cannot be read, is replaced by a fresh week, so the demo
 * always shows this week.
 */
export function startDemo({ SQL, schema, saved, save, instant = new Date() }) {
  const timeZone = lateMorningZone(instant);
  const today = wallClock(timeZone, instant).date;
  const week = mondayOf(today);
  let sqlite = saved?.week === week ? readable(SQL, saved.database) : null;
  if (!sqlite) {
    sqlite = freshWeek(SQL, schema, today);
    save({ week, database: sqlite.export() });
  }
  const env = {
    DB: d1Database(sqlite, { onWrite: () => save({ week, database: sqlite.export() }) }),
    API_TOKEN: DEMO_TOKEN,
    TIMEZONE: timeZone,
    // The defaults from wrangler.toml.
    DAY_START: "09:00",
    DAY_END: "21:00",
  };
  return (path, init) => worker.fetch(new Request(new URL(path, ORIGIN), init), env);
}

function freshWeek(SQL, schema, today) {
  const sqlite = new SQL.Database();
  sqlite.exec(schema);
  const insert = sqlite.prepare("INSERT INTO documents VALUES (?, ?, 1)");
  for (const [date, markdown] of Object.entries(demoWeek(today))) insert.run([date, markdown]);
  insert.free();
  return sqlite;
}

/** The saved database, or null if it is damaged or lacks the tables the planner needs. */
function readable(SQL, database) {
  let sqlite;
  try {
    sqlite = new SQL.Database(database);
    sqlite.exec("SELECT date, markdown, version FROM documents LIMIT 1");
    sqlite.exec("SELECT id, actor, summary, before, created_at FROM changes LIMIT 1");
    return sqlite;
  } catch {
    sqlite?.close();
    return null;
  }
}

/**
 * A fixed-offset time zone where it is now 11 in the morning, so that "Plan my day" has a day left
 * to plan whenever the page is opened. The date there is always today's date in UTC. Etc/GMT names
 * have the sign inverted: Etc/GMT-5 is UTC+5.
 */
export function lateMorningZone(instant) {
  const offset = 11 - instant.getUTCHours();
  if (offset === 0) return "Etc/GMT";
  return `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}
