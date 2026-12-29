/**
 * The part of the D1 API the planner's store uses, on top of SQLite compiled to WebAssembly
 * (sql.js): reads with `all` and `first`, writes with `batch`. Like D1, a batch is one
 * transaction: if any statement fails, none of them took effect.
 */
export function d1Database(sqlite, { onWrite = () => {} } = {}) {
  const execute = (sql, values) => {
    const statement = sqlite.prepare(sql);
    try {
      statement.bind(values);
      const results = [];
      while (statement.step()) results.push(statement.getAsObject());
      return { results };
    } finally {
      statement.free();
    }
  };

  const prepare = (sql, values = []) => ({
    sql,
    values,
    bind: (...bound) => prepare(sql, bound),
    all: async () => execute(sql, values),
    first: async () => execute(sql, values).results[0] ?? null,
  });

  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(({ sql, values }) => execute(sql, values));
        sqlite.exec("COMMIT");
        onWrite();
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
