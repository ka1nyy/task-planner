import { conflict } from "./errors.js";

const ATTEMPTS = 5;
const KEPT_CHANGES = 100;

/**
 * Applies an edit to one or more documents as a single change.
 *
 * `edit` gets a Map of date → markdown, modifies it and returns a summary for the change log. It may
 * run several times: if another writer commits between our read and our write, it is repeated on
 * the fresh documents. The second argument holds the documents as stored, with their versions.
 */
export async function change(db, { actor, dates, edit }) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const documents = await readDocuments(db, dates);
    const edited = new Map([...documents].map(([date, { markdown }]) => [date, markdown]));
    const summary = edit(edited, documents);
    const changed = [...documents.values()].filter(
      ({ date, markdown }) => edited.get(date) !== markdown,
    );
    if (!changed.length) return null;

    const before = Object.fromEntries(changed.map(({ date, markdown }) => [date, markdown]));
    const committed = await commit(db, [
      db
        .prepare(
          "INSERT INTO changes (actor, summary, before, created_at) VALUES (?, ?, ?, ?) RETURNING id",
        )
        .bind(actor, summary, JSON.stringify(before), new Date().toISOString()),
      writeDocuments(
        db,
        changed.map((document) => ({ ...document, markdown: edited.get(document.date) })),
      ),
      db
        .prepare("DELETE FROM changes WHERE id <= (SELECT MAX(id) FROM changes) - ?")
        .bind(KEPT_CHANGES),
    ]);
    if (committed) return { id: committed[0].results[0].id, summary };
  }
  throw conflict("The plan is being changed by someone else right now. Try again.");
}

/** Only the newest change can be undone, so what is restored is exactly what it replaced. */
export async function undo(db, id) {
  const last = await lastChange(db);
  if (last?.id !== id) {
    throw conflict(last ? "There are newer changes. Undo those first." : "Nothing to undo.");
  }
  const before = JSON.parse(last.before);
  const documents = await readDocuments(db, Object.keys(before));
  const committed = await commit(db, [
    writeDocuments(
      db,
      [...documents.values()].map((document) => ({ ...document, markdown: before[document.date] })),
    ),
    db.prepare("DELETE FROM changes WHERE id = ?").bind(id),
  ]);
  if (!committed) throw conflict("The plan changed while undoing. Look at it and try again.");
  return last.summary;
}

export async function lastChange(db) {
  return db.prepare("SELECT * FROM changes ORDER BY id DESC LIMIT 1").first();
}

/** A date nobody has written to yet reads as an empty document at version 0. */
export async function readDocuments(db, dates) {
  const { results } = await db
    .prepare("SELECT * FROM documents WHERE date IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(dates))
    .all();
  const stored = new Map(results.map((row) => [row.date, row]));
  return new Map(
    dates.map((date) => [date, stored.get(date) ?? { date, markdown: "", version: 0 }]),
  );
}

/** One statement for any number of documents: the free plan allows 50 queries per request. */
function writeDocuments(db, documents) {
  return db
    .prepare(
      `INSERT INTO documents (date, markdown, version)
       SELECT value ->> 'date', value ->> 'markdown', value ->> 'version' + 1 FROM json_each(?)
       WHERE true
       ON CONFLICT (date) DO UPDATE SET markdown = excluded.markdown, version = excluded.version`,
    )
    .bind(JSON.stringify(documents));
}

/** Runs the statements in one transaction. Returns null if a document was changed meanwhile. */
async function commit(db, statements) {
  try {
    return await db.batch(statements);
  } catch (error) {
    if (error.message.includes("stale document")) return null;
    throw error;
  }
}
