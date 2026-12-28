// Stands in for Cloudflare's D1 database, which is SQLite too.
import { DatabaseSync } from "node:sqlite";
import type { Database, Statement } from "../server/accounts.ts";

export function testDatabase(): Database & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  const prepare = (sql: string, values: unknown[] = []): Statement => {
    // D1 numbers its parameters ?1, ?2. Naming them the same way lets one be used twice.
    const named = () => Object.fromEntries(values.map((v, i) => [`?${i + 1}`, v])) as Record<string, string | number | null>;
    return {
      bind: (...given) => prepare(sql, given),
      first: async <T>() => (raw.prepare(sql).get(named()) as T) ?? null,
      all: async <T>() => ({ results: raw.prepare(sql).all(named()) as T[] }),
      run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(named()).changes) } }),
    };
  };
  return { raw, prepare: (sql) => prepare(sql), batch: async (list) => { for (const s of list) await s.run(); } };
}
