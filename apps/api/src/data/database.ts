import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

type Row = Record<string, unknown>;
type Query = (text: string, values?: unknown[]) => Promise<Row[]>;

export type Database = {
  ping(): Promise<boolean>;
  query: Query;
  /** All of it or nothing. For long work, so its queries may take a minute each. */
  transaction(work: (query: Query) => Promise<void>): Promise<void>;
  /** Brings the tables up to date. Safe to call again, and from several processes at once. */
  migrate(): Promise<void>;
  close(): Promise<void>;
};

const MIGRATIONS = new URL("./migrations/", import.meta.url);
/** Any number, as long as nothing else in this database locks the same one. */
const MIGRATION_LOCK = 5_439;
const LONG_QUERY_MS = 60_000;

export function createDatabase(url: string): Database {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 2_000,
    query_timeout: 2_000,
  });
  // An idle connection can drop at any time. Without a listener, that would crash the process.
  pool.on("error", () => {});

  async function transaction(work: (query: Query) => Promise<void>) {
    const client = await pool.connect();
    // While we hold a connection the pool doesn't listen for its errors, and an unheard one ends the process.
    client.on("error", () => {});
    // pg accepts a limit for one query, which its types leave out.
    const query: Query = async (text, values) => {
      const limited = { text, values, query_timeout: LONG_QUERY_MS } as pg.QueryConfig;
      return (await client.query(limited)).rows;
    };
    try {
      await client.query("begin");
      await work(query);
      await client.query("commit");
      client.release();
    } catch (error) {
      // Closing the connection also undoes whatever was half done.
      client.release(true);
      throw error;
    }
  }

  async function applyMigrations(query: Query) {
    await query("select pg_advisory_xact_lock($1)", [MIGRATION_LOCK]);
    await query(
      "create table if not exists migration (name text primary key, applied_at timestamptz not null default now())",
    );
    const applied = new Set((await query("select name from migration")).map((row) => row.name));
    const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
    for (const name of files.filter((name) => !applied.has(name))) {
      await query(await readFile(new URL(name, MIGRATIONS), "utf8"));
      await query("insert into migration (name) values ($1)", [name]);
    }
  }

  return {
    async ping() {
      try {
        await pool.query("select 1");
        return true;
      } catch {
        return false;
      }
    },
    query: async (text, values) => (await pool.query(text, values)).rows,
    transaction,
    migrate: () => transaction(applyMigrations),
    close: () => pool.end(),
  };
}
